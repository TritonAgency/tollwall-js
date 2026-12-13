// happy-dom's sendBeacon performs a real network request. Tests never touch the network: refuse
// the beacon so the SDK falls back to fetch, which every test replaces with a mock.
import { beforeEach } from 'vitest';

beforeEach(() => {
  Object.defineProperty(navigator, 'sendBeacon', { value: () => false, configurable: true, writable: true });
});
