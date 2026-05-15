console.log("loading background script");

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type === "JOB") {
  }
});
