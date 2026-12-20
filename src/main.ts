import './style.css';
import './assets/classic-scrollbars.css';
import { createApp } from 'vue';

import App from './App.vue';
import { applyStoredTheme } from './themes/early';
import { initClassicScrollbarStyle } from './utils/nativeScrollbarPreference';

applyStoredTheme();
initClassicScrollbarStyle();

createApp(App).mount('#app');
