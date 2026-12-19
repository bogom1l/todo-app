// Classic script (not a module) so both the page and the service worker can load it.
// Firebase web config (Firebase console -> Project settings -> Your apps).
// These values are public by design; your data is protected by firestore.rules.
self.APP_CONFIG = {
  firebase: {
    apiKey: 'AIzaSyCuNUFfoWozOtPgDO6IRShqAsj4xUjDXUQ',
    authDomain: 'today-9ca31.firebaseapp.com',
    projectId: 'today-9ca31',
    storageBucket: 'today-9ca31.firebasestorage.app',
    messagingSenderId: '926994298943',
    appId: '1:926994298943:web:c197d3bf69e34dac33208a',
  },
  // Firebase console -> Project settings -> Cloud Messaging -> Web Push certificates -> Key pair
  vapidKey: 'BLcZD61i_IZMBwSar2fqH5_RGFiqefZxdcQ7SC0m2JdZE6mCJspmbZdm-sc0Kiota7oq9HwVxOuBz6HJS9apu6M',
};
self.FIREBASE_SDK = 'https://www.gstatic.com/firebasejs/10.14.1';
