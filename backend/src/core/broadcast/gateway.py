"""ApiGatewayManagementApi broadcast helper with automatic pruning of 410 Gone connections."""

import json
import logging
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Any

import boto3
from botocore.exceptions import ClientError

from core.config import AWS_REGION
from core.models.websocket import (
    MsgParticipantLeft,
    MsgParticipantUpdated,
    ParticipantLeftPayload,
    ParticipantUpdatedPayload,
    WsEnvelope,
)
from core.repository.base import current_epoch_ms
from core.repository.connection_repo import ConnectionRepository
from core.repository.room_repo import RoomRepository

logger = logging.getLogger(__name__)
_apigw_clients: dict[str, Any] = {}


def get_apigw_client(endpoint_url: str):
    """Caches ApiGatewayManagementApi clients by endpoint_url."""
    if endpoint_url not in _apigw_clients:
        _apigw_clients[endpoint_url] = boto3.client(
            "apigatewaymanagementapi",
            endpoint_url=endpoint_url,
            region_name=AWS_REGION,
        )
    return _apigw_clients[endpoint_url]


def serialize_message(message: Any) -> bytes:
    """Serializes a WsEnvelope model or dict to utf-8 json bytes."""
    if isinstance(message, WsEnvelope):
        return message.model_dump_json(by_alias=True).encode("utf-8")
    if isinstance(message, dict):
        return json.dumps(message).encode("utf-8")
    if isinstance(message, str):
        return message.encode("utf-8")
    return bytes(message)


def _broadcast_presence(
    endpoint_url: str,
    room_id: str,
    participant_id: str,
    is_host: bool,
) -> None:
    now_ms = current_epoch_ms()
    try:
        if is_host:
            participant = RoomRepository().get_participant(room_id, participant_id)
            message = MsgParticipantUpdated(
                sent_at_ms=now_ms,
                payload=ParticipantUpdatedPayload(participant=participant),
            )
        else:
            message = MsgParticipantLeft(
                sent_at_ms=now_ms,
                payload=ParticipantLeftPayload(
                    participant_id=participant_id,
                    reason="disconnected",
                ),
            )
        broadcast_to_room(endpoint_url=endpoint_url, room_id=room_id, message=message)
    except Exception as e:
        logger.warning(
            "Failed to broadcast presence after stale connection",
            extra={
                "roomId": room_id,
                "participantId": participant_id,
                "error": str(e),
            },
        )


def _prune_connection(endpoint_url: str, connection_id: str) -> None:
    should_broadcast, room_id, participant_id, is_host = (
        ConnectionRepository().handle_disconnect(connection_id)
    )
    if should_broadcast and room_id and participant_id:
        _broadcast_presence(endpoint_url, room_id, participant_id, is_host)


def send_to_connection(
    endpoint_url: str,
    connection_id: str,
    message: Any,
    prune: bool = True,
) -> bool:
    """Sends payload to a single WebSocket connection.

    Returns:
        bool: True if sent, False if connection is Gone (410).
    """
    client = get_apigw_client(endpoint_url)
    payload_bytes = serialize_message(message)
    try:
        client.post_to_connection(
            ConnectionId=connection_id,
            Data=payload_bytes,
        )
        return True
    except ClientError as e:
        error_code = e.response.get("Error", {}).get("Code")
        if error_code in ("GoneException", "410"):
            if prune:
                _prune_connection(endpoint_url, connection_id)
            return False
        raise


def broadcast_to_room(
    endpoint_url: str,
    room_id: str,
    message: Any,
    exclude_connection_id: str | None = None,
) -> int:
    """Broadcasts payload to all active connections in a room (AP-8).

    Prunes stale (410 Gone) connections and broadcasts presence updates for them.

    Returns:
        int: Count of successfully delivered messages.
    """
    conn_repo = ConnectionRepository()
    connections = conn_repo.get_room_connections(room_id)
    connection_ids = [
        conn["connectionId"]
        for conn in connections
        if conn.get("connectionId")
        and (not exclude_connection_id or conn["connectionId"] != exclude_connection_id)
    ]
    if not connection_ids:
        return 0

    def deliver(connection_id: str) -> bool:
        return send_to_connection(
            endpoint_url=endpoint_url,
            connection_id=connection_id,
            message=message,
            prune=False,
        )

    sent_count = 0
    stale_ids: list[str] = []
    max_workers = min(10, len(connection_ids))
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        future_to_id = {
            executor.submit(deliver, connection_id): connection_id
            for connection_id in connection_ids
        }
        for future in as_completed(future_to_id):
            connection_id = future_to_id[future]
            try:
                if future.result():
                    sent_count += 1
                else:
                    stale_ids.append(connection_id)
            except Exception as e:
                logger.warning(
                    "Failed to deliver WebSocket message",
                    extra={"connectionId": connection_id, "error": str(e)},
                )

    for connection_id in stale_ids:
        _prune_connection(endpoint_url, connection_id)

    return sent_count
