"""WebSocket Lambda REQUEST Authorizer for $connect."""

from typing import Any

from core.auth.token import verify_room_token
from core.config import APP_ORIGIN
from core.errors import WatchPartyError
from core.models.common import RoomStatus
from core.repository.room_repo import RoomRepository

room_repo = RoomRepository()


def _policy(
    principal_id: str,
    effect: str,
    method_arn: str,
    context: dict[str, str] | None = None,
) -> dict[str, Any]:
    return {
        "principalId": principal_id,
        "policyDocument": {
            "Version": "2012-10-17",
            "Statement": [
                {
                    "Action": "execute-api:Invoke",
                    "Effect": effect,
                    "Resource": method_arn,
                }
            ],
        },
        "context": context or {},
    }


def _deny(method_arn: str) -> dict[str, Any]:
    return _policy("anonymous", "Deny", method_arn)


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    """Authorizes incoming WebSocket connection via query param ?token=<roomToken>."""
    method_arn = event.get("methodArn") or "*"
    query_params = event.get("queryStringParameters") or {}
    token = query_params.get("token")

    headers = {
        str(key).lower(): value for key, value in (event.get("headers") or {}).items()
    }
    if headers.get("origin") != APP_ORIGIN:
        return _deny(method_arn)

    if not token:
        return _deny(method_arn)

    try:
        claims = verify_room_token(token)
        room = room_repo.get_room_summary(claims.room_id)
        if room.status != RoomStatus.OPEN:
            return _deny(method_arn)
        room_repo.get_participant(claims.room_id, claims.sub)
    except WatchPartyError:
        return _deny(method_arn)

    return _policy(
        claims.sub,
        "Allow",
        method_arn,
        {
            "roomId": claims.room_id,
            "participantId": claims.sub,
            "role": claims.role.value,
        },
    )
