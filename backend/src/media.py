"""Validate the JPEG frames submitted by the browser."""

import base64
import binascii
from io import BytesIO

from PIL import Image, UnidentifiedImageError


MIN_FRAME_EDGE = 160
MAX_FRAME_EDGE = 768
MAX_VIDEO_FRAMES = 6


def check_media(payload, *, return_frames=False):
    """Check quality and optionally return the decoded frames that pass."""
    if not isinstance(payload, dict) or payload.get("media_type") not in ("image", "video"):
        raise ValueError("media_type must be image or video")

    frames = payload.get("frames")
    is_video = payload["media_type"] == "video"
    allowed_count = MAX_VIDEO_FRAMES if is_video else 1
    if not isinstance(frames, list) or not 1 <= len(frames) <= allowed_count:
        raise ValueError("invalid frame count")

    usable = 0
    usable_frames = []
    for frame in frames:
        if not isinstance(frame, str) or not frame:
            raise ValueError("expected an encoded JPEG frame")
        try:
            data = base64.b64decode(frame, validate=True)
            with Image.open(BytesIO(data), formats=["JPEG"]) as image:
                if max(image.size) > MAX_FRAME_EDGE:
                    raise ValueError("frame exceeds maximum dimensions")
                image.load()
                darkest, brightest = image.convert("L").getextrema()
                if min(image.size) >= MIN_FRAME_EDGE and brightest > darkest:
                    usable += 1
                    if return_frames:
                        usable_frames.append(image.copy())
        except (binascii.Error, UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
            raise ValueError("invalid JPEG frame") from exc

    enough_frames = usable >= (2 if is_video else 1)
    if return_frames:
        return usable_frames if enough_frames else []
    return enough_frames
