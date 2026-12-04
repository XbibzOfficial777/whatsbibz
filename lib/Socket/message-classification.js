/** Internal stanza classification. These values are not proof of server or UI behavior. */
import { normalizeMessageContent } from "../Utils/messages.js";

export const getMessageType = (message) => {
  const normalizedMessage = normalizeMessageContent(message);
  if (!normalizedMessage) return "text";
  if (
    normalizedMessage.reactionMessage ||
    normalizedMessage.encReactionMessage
  ) {
    return "reaction";
  }
  if (
    normalizedMessage.pollCreationMessage ||
    normalizedMessage.pollCreationMessageV2 ||
    normalizedMessage.pollCreationMessageV3 ||
    normalizedMessage.pollUpdateMessage
  ) {
    return "poll";
  }
  if (normalizedMessage.eventMessage) {
    return "event";
  }
  if (getMediaType(normalizedMessage) !== "") {
    return "media";
  }
  return "text";
};
export const getMediaType = (message) => {
  if (message.imageMessage) {
    return "image";
  } else if (message.videoMessage) {
    return message.videoMessage.gifPlayback ? "gif" : "video";
  } else if (message.audioMessage) {
    return message.audioMessage.ptt ? "ptt" : "audio";
  } else if (message.contactMessage) {
    return "vcard";
  } else if (message.documentMessage) {
    return "document";
  } else if (message.contactsArrayMessage) {
    return "contact_array";
  } else if (message.liveLocationMessage) {
    return "livelocation";
  } else if (message.stickerMessage) {
    return message.stickerMessage.isLottie
      ? "1p_sticker"
      : message.stickerMessage.isAvatar
        ? "avatar_sticker"
        : "sticker";
  } else if (message.listMessage) {
    return "list";
  } else if (message.listResponseMessage) {
    return "list_response";
  } else if (message.buttonsResponseMessage) {
    return "buttons_response";
  } else if (message.orderMessage) {
    return "order";
  } else if (message.productMessage) {
    return "product";
  } else if (message.interactiveResponseMessage) {
    return "native_flow_response";
  } else if (message.groupInviteMessage) {
    return "url";
  }
  return "";
};
