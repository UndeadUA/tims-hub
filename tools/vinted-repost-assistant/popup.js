const statusEl = document.getElementById("status");
const queueEl = document.getElementById("queueStatus");
const cancelQueueBtn = document.getElementById("cancelQueue");

chrome.storage.local.get(["pendingRepost", "bulkJob"], (res) => {
  const data = res.pendingRepost;
  statusEl.textContent = data
    ? `Pending: "${data.title || "(untitled)"}" — will fill in on the next sell page you open.`
    : "No single repost pending.";

  const job = res.bulkJob;
  if (job && job.active) {
    queueEl.style.display = "block";
    cancelQueueBtn.style.display = "block";
    const done = job.queue.filter((i) => i.status === "done").length;
    queueEl.textContent = `Queue: ${done} of ${job.queue.length} done. Next: ${
      job.queue[job.index] ? job.queue[job.index].title : "—"
    }`;
  }
});

chrome.storage.local.get("hubSync", ({ hubSync }) => {
  if (hubSync) document.getElementById("hubStatus").textContent = `Hub: ${hubSync.text} (${new Date(hubSync.at).toLocaleString()})`;
});

document.getElementById("clear").onclick = () => {
  chrome.storage.local.remove("pendingRepost", () => {
    statusEl.textContent = "Cleared.";
  });
};

cancelQueueBtn.onclick = () => {
  chrome.storage.local.remove("bulkJob", () => {
    queueEl.textContent = "Queue cancelled.";
    cancelQueueBtn.style.display = "none";
  });
};
