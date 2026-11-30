import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Router } from 'vue-router';

const auth = vi.hoisted(() => ({ getAuthStatus: vi.fn() }));

vi.mock('../services/auth', () => ({ getAuthStatus: auth.getAuthStatus }));
vi.mock('../views/HomeView.vue', () => ({ default: { name: 'HomeView' } }));
vi.mock('../views/NodeDetailView.vue', () => ({ default: { name: 'NodeDetailView' } }));
vi.mock('../views/LoginView.vue', () => ({ default: { name: 'LoginView' } }));
vi.mock('../views/admin/AdminLayout.vue', () => ({ default: { name: 'AdminLayout' } }));
vi.mock('../views/admin/DashboardView.vue', () => ({ default: { name: 'DashboardView' } }));
vi.mock('../views/admin/AgentDetailView.vue', () => ({ default: { name: 'AgentDetailView' } }));
vi.mock('../views/NotFoundView.vue', () => ({ default: { name: 'NotFoundView' } }));

const cleanup: Array<() => void> = [];

beforeEach(() => {
  vi.resetModules();
  auth.getAuthStatus.mockReset();
  auth.getAuthStatus.mockResolvedValue({ logged_in: false });
  window.history.replaceState({}, '', '/');
});

afterEach(() => {
  while (cleanup.length) cleanup.pop()?.();
});

async function importRouterAt(path: string): Promise<Router> {
  window.history.replaceState({}, '', path);
  const { default: router } = await import('./index');
  cleanup.push(() => router.options.history.destroy());
  return router;
}

async function bootAt(path: string): Promise<Router> {
  const { createApp } = await import('vue');
  const router = await importRouterAt(path);
  createApp({ render: () => null }).use(router);
  await router.isReady();
  return router;
}

async function traverse(router: Router, delta: number) {
  await new Promise<void>((resolve) => {
    const stop = router.afterEach(() => {
      stop();
      resolve();
    });
    router.go(delta);
  });
}

describe('router history contract', () => {
  it.each([
    ['/', '/'],
    ['/node/agent-a', '/node/:id'],
    ['/login', '/login'],
    ['/install', '/install'],
    ['/admin/agents', '/admin/agents'],
    ['/admin/agents/agent-a', '/admin/agents/:id'],
    ['/admin/alerting/thresholds', '/admin/alerting/thresholds'],
  ])('resolves %s to %s', async (path, routePath) => {
    auth.getAuthStatus.mockResolvedValue({ logged_in: true });
    const router = await bootAt(path);
    expect(router.currentRoute.value.matched.at(-1)?.path).toBe(routePath);
  });

  it('renders the admin root through the authenticated dashboard child', async () => {
    auth.getAuthStatus.mockResolvedValue({ logged_in: true });
    const router = await bootAt('/admin');
    expect(router.currentRoute.value.fullPath).toBe('/admin');
    expect(router.currentRoute.value.matched).toHaveLength(2);
    expect(router.currentRoute.value.matched.at(-1)?.components?.default).toMatchObject({ name: 'DashboardView' });
  });

  it.each([
    ['/admin/settings', '/admin/maintenance/retention'],
    ['/admin/alerting', '/admin/alerting/thresholds'],
    ['/admin/site', '/admin/site/basic'],
    ['/admin/maintenance', '/admin/maintenance/retention'],
  ])('follows legacy redirect %s to %s', async (path, target) => {
    auth.getAuthStatus.mockResolvedValue({ logged_in: true });
    const router = await bootAt(path);
    expect(router.currentRoute.value.fullPath).toBe(target);
  });

  it('sends unauthenticated admin deep links through login with the full return path', async () => {
    const router = await bootAt('/admin/agents?tab=online');
    expect(router.currentRoute.value.path).toBe('/login');
    expect(router.currentRoute.value.query).toEqual({ redirect: '/admin/agents?tab=online' });
  });

  it('keeps authenticated admin deep links accessible', async () => {
    auth.getAuthStatus.mockResolvedValue({ logged_in: true });
    const router = await bootAt('/admin/agents/agent-a?tab=charts');
    expect(router.currentRoute.value.params).toEqual({ id: 'agent-a' });
    expect(router.currentRoute.value.query).toEqual({ tab: 'charts' });
  });

  it('keeps admin navigation available when the auth probe fails', async () => {
    auth.getAuthStatus.mockRejectedValue(new Error('probe unavailable'));
    const router = await bootAt('/admin/agents');
    expect(router.currentRoute.value.path).toBe('/admin/agents');
  });

  it('does not probe auth for public routes', async () => {
    const router = await bootAt('/node/agent-a');
    expect(auth.getAuthStatus).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe('/node/agent-a');
  });

  it('updates the same admin detail route record when the id changes', async () => {
    auth.getAuthStatus.mockResolvedValue({ logged_in: true });
    const router = await bootAt('/admin/agents/agent-a');
    const record = router.currentRoute.value.matched.at(-1);

    await router.push('/admin/agents/agent-b?tab=charts');
    expect(router.currentRoute.value.matched.at(-1)).toBe(record);
    expect(router.currentRoute.value.params).toEqual({ id: 'agent-b' });
    expect(router.currentRoute.value.query).toEqual({ tab: 'charts' });
  });

  it('replace updates the URL without adding a history entry', async () => {
    const router = await bootAt('/node/agent-a');
    const historyLength = window.history.length;
    await router.replace('/node/agent-b?tab=charts');
    expect(router.currentRoute.value.fullPath).toBe('/node/agent-b?tab=charts');
    expect(window.location.pathname).toBe('/node/agent-b');
    expect(window.history.length).toBe(historyLength);
  });

  it('preserves params and query through back and forward navigation', async () => {
    const router = await bootAt('/node/agent-a?tab=charts');
    await router.push('/node/agent-b?tab=probes');

    await traverse(router, -1);
    expect(router.currentRoute.value.fullPath).toBe('/node/agent-a?tab=charts');
    expect(router.currentRoute.value.params).toEqual({ id: 'agent-a' });

    await traverse(router, 1);
    expect(router.currentRoute.value.fullPath).toBe('/node/agent-b?tab=probes');
    expect(router.currentRoute.value.params).toEqual({ id: 'agent-b' });
  });

  it('matches a directly loaded deep link as HTML5 history', async () => {
    const router = await bootAt('/node/agent-a?tab=charts&range=7d');
    expect(router.currentRoute.value.fullPath).toBe('/node/agent-a?tab=charts&range=7d');
    expect(router.currentRoute.value.params).toEqual({ id: 'agent-a' });
    expect(window.location.pathname).toBe('/node/agent-a');
    expect(window.location.hash).toBe('');
  });

  it('routes unknown paths to the lazy 404 view', async () => {
    const router = await bootAt('/missing/deep/link');
    expect(router.currentRoute.value.matched).toHaveLength(1);
    expect(router.currentRoute.value.matched[0]?.path).toBe('/:pathMatch(.*)*');
    expect(router.currentRoute.value.matched[0]?.components?.default).toMatchObject({ name: 'NotFoundView' });
  });

  it('keeps Home eager and public/admin detail views lazy but loadable', async () => {
    const router = await importRouterAt('/node/agent-a');
    const routeByPath = (path: string) => router.getRoutes().find((route) => route.path === path);

    expect(typeof routeByPath('/')?.components?.default).not.toBe('function');
    expect(typeof routeByPath('/node/:id')?.components?.default).toBe('function');
    expect(typeof routeByPath('/admin')?.components?.default).toBe('function');

    await router.push('/node/agent-a');
    expect(router.currentRoute.value.matched.at(-1)?.components?.default).toMatchObject({ name: 'NodeDetailView' });

    auth.getAuthStatus.mockResolvedValue({ logged_in: true });
    await router.push('/admin/agents/agent-a');
    expect(router.currentRoute.value.matched.at(-1)?.components?.default).toMatchObject({ name: 'AgentDetailView' });
  });
});
