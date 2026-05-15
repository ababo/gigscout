import { MessageType, type Message } from "./message";

console.info("starting gigscout background worker");

chrome.runtime.onMessage.addListener((msg: Message, sender) => {
  if (msg.type === MessageType.JOB) {
    console.debug(
      `received ${msg.format} job ${msg.id} from tab ${sender.tab?.index}`,
    );
  }
});
