"""WebSocket $default Message Router Lambda Handler."""

import json
from typing import Any

from aws_lambda_powertools import Logger
from pydantic import TypeAdapter
from pydantic import ValidationError as PydanticValidationError

from core.broadcast.gateway import broadcast_to_room, get_apigw_client, send_to_connection
from core.config import MAX_CLIENT_MSG_BYTES
from core.errors import VersionConflictError, WatchPartyError
from core.models.common import ErrorCode, Role
from core.models.websocket import (
    ChatMessagePayload,
    ClientMessage,
    ClockPongPayload,
    ErrorPayload,
    MsgChatMessage,
    MsgClockPong,
    MsgError,
    MsgParticipantUpdated,
    MsgPlaybackState,
    MsgReactionAdded,
    MsgRoomSnapshot,
    MsgSessionEnded,
    ParticipantUpdatedPayload,
    PlaybackStatePayload,
    ReactionAddedPayload,
    RoomSnapshotPayload,
    SessionEndedPayload,
)
from core.repository.base import current_epoch_ms
from core.repository.connection_repo import ConnectionRepository
from core.repository.playback_repo import PlaybackRepository
from core.repository.room_repo import RoomRepository

logger = Logger(service="ws-message")
conn_repo = ConnectionRepository()
room_repo = RoomRepository()
playback_repo = PlaybackRepository()
client_msg_adapter = TypeAdapter(ClientMessage)

RATE_LIMITS: dict[str, tuple[int, int]] = {
    "clock.ping": (10, 10),
    "playback.command": (10, 10),
    "player.status": (10, 10),
    "chat.send": (5, 10),
    "reaction.send": (10, 10),
    "metrics.report": (1, 15),
}


def get_apigw_endpoint(event: dict[str, Any]) -> str:
    domain = event["requestContext"]["domainName"]
    stage = event["requestContext"]["stage"]
    return f"https://{domain}/{stage}"


def _close_connection(endpoint_url: str, connection_id: str) -> None:
    try:
        get_apigw_client(endpoint_url).delete_connection(ConnectionId=connection_id)
    except Exception as e:
        logger.warning(
            "Failed to delete expired WebSocket connection",
            extra={"connectionId": connection_id, "error": str(e)},
        )
    conn_repo.handle_disconnect(connection_id)


def _handle_playback_command(
    msg: Any,
    endpoint_url: str,
    connection_id: str,
    room_id: str,
    participant_id: str,
    now_ms: int,
) -> None:
    caller = room_repo.get_participant(room_id, participant_id)
    if caller.role == Role.VIEWER:
        send_to_connection(
            endpoint_url=endpoint_url,
            connection_id=connection_id,
            message=MsgError(
                request_id=msg.request_id,
                sent_at_ms=now_ms,
                payload=ErrorPayload(
                    code=ErrorCode.FORBIDDEN,
                    message="Viewer role cannot control playback.",
                    details={"requiredRole": Role.CONTROLLER.value},
                ),
            ),
        )
        return

    try:
        new_state = playback_repo.update_playback_state(
            room_id=room_id,
            action=msg.payload.action,
            position_sec=msg.payload.position_sec,
            base_version=msg.payload.base_version,
        )
        broadcast_to_room(
            endpoint_url=endpoint_url,
            room_id=room_id,
            message=MsgPlaybackState(
                request_id=msg.request_id,
                sent_at_ms=now_ms,
                payload=PlaybackStatePayload(
                    state=new_state,
                    action=msg.payload.action,
                    caused_by=participant_id,
                ),
            ),
        )
    except VersionConflictError as e:
        current_state = playback_repo.get_playback_state(room_id)
        send_to_connection(
            endpoint_url=endpoint_url,
            connection_id=connection_id,
            message=MsgError(
                request_id=msg.request_id,
                sent_at_ms=now_ms,
                payload=ErrorPayload(
                    code=ErrorCode.VERSION_CONFLICT,
                    message=str(e),
                    details={"currentState": current_state.model_dump(by_alias=True)},
                ),
            ),
        )


def _dispatch_message(
    msg: Any,
    endpoint_url: str,
    connection_id: str,
    room_id: str,
    participant_id: str,
    now_ms: int,
) -> None:
    msg_type = msg.type

    if msg_type == "session.resume":
        snapshot_dict = room_repo.get_room_snapshot(room_id, participant_id)
        send_to_connection(
            endpoint_url=endpoint_url,
            connection_id=connection_id,
            message=MsgRoomSnapshot(
                request_id=msg.request_id,
                sent_at_ms=now_ms,
                payload=RoomSnapshotPayload.model_validate(snapshot_dict),
            ),
        )

    elif msg_type == "clock.ping":
        send_to_connection(
            endpoint_url=endpoint_url,
            connection_id=connection_id,
            message=MsgClockPong(
                request_id=msg.request_id,
                sent_at_ms=now_ms,
                payload=ClockPongPayload(
                    client_send_ms=msg.payload.client_send_ms,
                    server_time_ms=now_ms,
                ),
            ),
        )

    elif msg_type == "playback.command":
        _handle_playback_command(
            msg=msg,
            endpoint_url=endpoint_url,
            connection_id=connection_id,
            room_id=room_id,
            participant_id=participant_id,
            now_ms=now_ms,
        )

    elif msg_type == "chat.send":
        caller = room_repo.get_participant(room_id, participant_id)
        chat_msg = room_repo.save_chat_message(
            room_id=room_id,
            participant_id=participant_id,
            display_name=caller.display_name,
            text=msg.payload.text,
        )
        broadcast_to_room(
            endpoint_url=endpoint_url,
            room_id=room_id,
            message=MsgChatMessage(
                request_id=msg.request_id,
                sent_at_ms=now_ms,
                payload=ChatMessagePayload(message=chat_msg),
            ),
        )

    elif msg_type == "reaction.send":
        room_repo.get_participant(room_id, participant_id)
        broadcast_to_room(
            endpoint_url=endpoint_url,
            room_id=room_id,
            message=MsgReactionAdded(
                request_id=msg.request_id,
                sent_at_ms=now_ms,
                payload=ReactionAddedPayload(
                    participant_id=participant_id,
                    emoji=msg.payload.emoji,
                ),
            ),
        )

    elif msg_type == "player.status":
        updated_participant = room_repo.update_player_status(
            room_id=room_id,
            participant_id=participant_id,
            status=msg.payload.status,
        )
        broadcast_to_room(
            endpoint_url=endpoint_url,
            room_id=room_id,
            message=MsgParticipantUpdated(
                request_id=msg.request_id,
                sent_at_ms=now_ms,
                payload=ParticipantUpdatedPayload(participant=updated_participant),
            ),
        )

    elif msg_type == "heartbeat":
        logger.debug(f"Acknowledged heartbeat from {participant_id}")
    elif msg_type == "metrics.report":
        logger.info(
            "Client metrics report",
            extra={
                "participantId": participant_id,
                "windowSec": msg.payload.window_sec,
                "maxDriftMs": max((abs(v) for v in msg.payload.drift_ms), default=0),
                "rttMs": msg.payload.rtt_ms,
                "joinToFirstFrameMs": msg.payload.join_to_first_frame_ms,
            },
        )


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    req_context = event["requestContext"]
    connection_id = req_context["connectionId"]
    endpoint_url = get_apigw_endpoint(event)
    now_ms = current_epoch_ms()

    # 1. Fetch connection session
    conn = conn_repo.get_connection(connection_id)
    if not conn:
        logger.warning(f"Connection '{connection_id}' not found in active connections table.")
        return {"statusCode": 403, "body": "Forbidden"}

    room_id = conn["roomId"]
    participant_id = conn["participantId"]
    room_expires_at_ms = int(conn.get("roomExpiresAtMs", 0))

    # 2. Check room expiration (AP-15)
    if room_expires_at_ms > 0 and now_ms >= room_expires_at_ms:
        send_to_connection(
            endpoint_url=endpoint_url,
            connection_id=connection_id,
            message=MsgSessionEnded(
                sent_at_ms=now_ms,
                payload=SessionEndedPayload(reason="expired"),
            ),
        )
        _close_connection(endpoint_url, connection_id)
        return {"statusCode": 200, "body": "Room expired"}

    # 3. Parse and validate message JSON
    body_str = event.get("body") or "{}"
    if not isinstance(body_str, str):
        body_str = json.dumps(body_str)
    if len(body_str.encode("utf-8")) > MAX_CLIENT_MSG_BYTES:
        send_to_connection(
            endpoint_url=endpoint_url,
            connection_id=connection_id,
            message=MsgError(
                sent_at_ms=now_ms,
                payload=ErrorPayload(
                    code=ErrorCode.PAYLOAD_TOO_LARGE,
                    message=f"Message exceeds {MAX_CLIENT_MSG_BYTES} bytes.",
                    details={"maxBytes": MAX_CLIENT_MSG_BYTES},
                ),
            ),
        )
        return {"statusCode": 200}

    request_id = None
    try:
        raw_json = json.loads(body_str)
        request_id = raw_json.get("requestId")
        msg = client_msg_adapter.validate_python(raw_json)
    except PydanticValidationError as e:
        first_err = e.errors()[0] if e.errors() else {}
        field = str(first_err.get("loc", ["unknown"])[-1])
        send_to_connection(
            endpoint_url=endpoint_url,
            connection_id=connection_id,
            message=MsgError(
                request_id=request_id,
                sent_at_ms=now_ms,
                payload=ErrorPayload(
                    code=ErrorCode.VALIDATION_ERROR,
                    message=f"Invalid message format for field '{field}'.",
                    details={"field": field},
                ),
            ),
        )
        return {"statusCode": 200}
    except Exception:
        send_to_connection(
            endpoint_url=endpoint_url,
            connection_id=connection_id,
            message=MsgError(
                request_id=request_id,
                sent_at_ms=now_ms,
                payload=ErrorPayload(
                    code=ErrorCode.VALIDATION_ERROR,
                    message="Malformed JSON payload.",
                ),
            ),
        )
        return {"statusCode": 200}

    # 4. Enforce per-connection rate limits
    rate_limit = RATE_LIMITS.get(msg.type)
    if rate_limit is not None:
        limit, window_sec = rate_limit
        if not conn_repo.check_rate_limit(connection_id, conn, msg.type, limit, window_sec):
            send_to_connection(
                endpoint_url=endpoint_url,
                connection_id=connection_id,
                message=MsgError(
                    request_id=request_id,
                    sent_at_ms=now_ms,
                    payload=ErrorPayload(
                        code=ErrorCode.RATE_LIMITED,
                        message="Too many messages. Please slow down.",
                        details={"retryAfterSec": window_sec},
                    ),
                ),
            )
            return {"statusCode": 200}

    # 5. Dispatch message based on type
    try:
        _dispatch_message(
            msg=msg,
            endpoint_url=endpoint_url,
            connection_id=connection_id,
            room_id=room_id,
            participant_id=participant_id,
            now_ms=now_ms,
        )

    except WatchPartyError as e:
        send_to_connection(
            endpoint_url=endpoint_url,
            connection_id=connection_id,
            message=MsgError(
                request_id=request_id,
                sent_at_ms=now_ms,
                payload=ErrorPayload(
                    code=ErrorCode(e.code)
                    if e.code in ErrorCode.__members__
                    else ErrorCode.INTERNAL_ERROR,
                    message=e.message,
                    details=e.details,
                ),
            ),
        )
    except Exception:
        logger.exception("Unexpected error in ws_message handler")
        send_to_connection(
            endpoint_url=endpoint_url,
            connection_id=connection_id,
            message=MsgError(
                request_id=request_id,
                sent_at_ms=now_ms,
                payload=ErrorPayload(
                    code=ErrorCode.INTERNAL_ERROR,
                    message="Internal server error.",
                ),
            ),
        )

    return {"statusCode": 200, "body": "OK"}
