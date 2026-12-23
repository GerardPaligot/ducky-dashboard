// Shows notifications. It caches nothing, so the page always comes from the Mac.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) =>
  event.waitUntil(self.clients.claim()),
);

self.addEventListener("push", (event) => {
  const { title, body, path } = event.data.json();
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/icon-192.png",
      data: path,
    }),
  );
});

async function open(path) {
  const [page] = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });
  if (!page) return self.clients.openWindow(path);
  page.postMessage({ hash: path.slice(path.indexOf("#")) });
  return page.focus();
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data));
});
