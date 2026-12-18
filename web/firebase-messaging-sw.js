// Firebase Cloud Messaging background service worker for Flutter Web portals.
// Replace the firebaseConfig values with your Firebase Web app config (or run `flutterfire configure`).
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');

const params = new URLSearchParams(self.location.search);
const apiKey = params.get('apiKey');
const projectId = params.get('projectId');
const messagingSenderId = params.get('senderId');
const appId = params.get('appId');

if (apiKey && projectId && messagingSenderId && appId) {
  firebase.initializeApp({ apiKey, projectId, messagingSenderId, appId });
  const messaging = firebase.messaging();
  messaging.onBackgroundMessage((payload) => {
    const title = payload.notification?.title || 'Kaksha ERP';
    const body = payload.notification?.body || 'You have a new school notification.';
    self.registration.showNotification(title, {
      body,
      icon: '/icons/Icon-192.png',
      data: payload.data || {},
    });
  });
}
