import './style.css';
import { createApp } from 'vue';
import App from './App.vue';
import { applyStoredTheme } from './themes/early';
import { initOverlayScrollbars } from './utils/initOverlayScrollbars';

applyStoredTheme();

createApp(App).mount('#app');
initOverlayScrollbars();

