import '../../itei-design-system/tokens.css'
import './team.css'
import { mount } from 'svelte'
import App from './App.svelte'

// Team data stays in memory; retire any legacy CF-Navs offline worker on this origin.
if ('serviceWorker' in navigator) {
  void navigator.serviceWorker.getRegistrations().then(registrations => Promise.all(registrations.map(registration => registration.unregister())))
}
if ('caches' in window) void caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('cf-navs')).map(key => caches.delete(key))))
mount(App, { target: document.getElementById('app')! })
