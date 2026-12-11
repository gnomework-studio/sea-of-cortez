import './styles.css';
import { GameApp } from './ui/GameApp';

const appRoot = document.getElementById('app');
if (appRoot) {
  const game = new GameApp(appRoot);
  game.mount();
}
