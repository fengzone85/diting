import { createApp } from 'vue';
import './styles/main.css';
// 外观运行时在根入口初始化，确保登录页/安装页等无 AppHeader 的页面也应用主题。
import './composables/useTheme';
import App from './App.vue';
import router from './router';
import { initI18n } from './composables/useI18n';

async function mount() {
  await initI18n();
  createApp(App).use(router).mount('#app');
}

void mount();
