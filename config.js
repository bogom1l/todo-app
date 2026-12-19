// Classic script (not a module) so both the page and the service worker can load it.
// Paste your Firebase web config here (Firebase console -> Project settings -> Your apps).
// These values are public by design; your data is protected by firestore.rules.
self.APP_CONFIG = {
  firebase: {
    apiKey: 'PASTE_API_KEY',
    authDomain: 'PASTE_PROJECT_ID.firebaseapp.com',
    projectId: 'PASTE_PROJECT_ID',
    storageBucket: 'PASTE_PROJECT_ID.firebasestorage.app',
    messagingSenderId: 'PASTE_SENDER_ID',
    appId: 'PASTE_APP_ID',
  },
  // Firebase console -> Project settings -> Cloud Messaging -> Web Push certificates -> Key pair
  vapidKey: 'PASTE_VAPID_KEY',
};
self.FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/10.14.1';
