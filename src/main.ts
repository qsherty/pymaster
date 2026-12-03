import { mountApp } from './ui';

const target = document.querySelector<HTMLElement>('#app');
if (target) mountApp(target);
