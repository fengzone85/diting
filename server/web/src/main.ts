import { createApp } from 'vue';
import './styles/main.css';
import App from './App.vue';
import router from './router';
import { initI18n } from './composables/useI18n';

async function mount() {
  await initI18n();
  createApp(App).use(router).mount('#app');
}

void mount();
