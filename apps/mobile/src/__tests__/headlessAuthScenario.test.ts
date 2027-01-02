export {};

const { World } = require('../../test/headless/world.cjs');
const { LEADER, PEER, GROUP_ID } = require('../../test/headless/backend.cjs');

describe.each(['ios', 'android'])('headless authentication operations on %s', platform => {
  jest.setTimeout(120000);

  const control = (value: any, id: string) => value.presentation.hosts.find((host: any) => host.testId === id && host.value !== undefined);
  const texts = (value: any) => value.presentation.hosts.map((host: any) => host.text).filter(Boolean).join('\n');
  const calls = (world: any, name: string) => world.backend.trace.filter((call: any) => call.name === name);
  async function login(world: any, id = 'login', authFixtures?: any) {
    const device = await world.device({ id, userId: null, platform, screen: { name: 'Login' }, authFixtures });
    await world.waitFor(device, (value: any) => value.presentation.preferences.ready && !value.presentation.session.initializing, 'signed out Login');
    await device.perform('preferences.setLanguage', { args: ['en'] });
    return device;
  }
  async function address(device: any, email: string) {
    await device.perform('auth.email.open');
    await device.perform('auth.email.edit', { value: email });
    await device.perform('auth.email.next');
  }
  async function credentials(device: any, email = 'leader@headless.test', password = 'Headless123!') {
    await address(device, email);
    await device.perform('auth.password.edit', { value: password });
  }
  async function launchLogin(device: any) {
    return device.perform('home.login');
  }
  async function enterTeam(device: any) {
    return device.perform('teams.enter', { groupId: GROUP_ID });
  }

  it('validates credentials locally, preserves drafts and blocks duplicate email sign in', async () => {
    const world = new World();
    try {
      const device = await login(world);
      await device.perform('auth.email.open');
      await device.perform('auth.email.edit', { value: 'wrong' });
      expect(await device.perform('auth.email.next')).toEqual({ invoked: false, reason: 'disabled' });
      expect(calls(world, 'signInWithPassword')).toEqual([]);
      await device.perform('auth.email.edit', { value: '  leader@headless.test  ' });
      await device.perform('auth.email.next');
      expect(texts(await device.observe())).toContain('leader@headless.test');
      await device.perform('auth.password.edit', { value: 'badpass' });
      await device.perform('auth.password.reveal');
      expect(control(await device.observe(), 'login-password').secureTextEntry).toBe(false);
      await device.perform('auth.password.reveal');
      expect(control(await device.observe(), 'login-password').secureTextEntry).toBe(true);
      await device.perform('auth.email.submit');
      await world.settle();
      expect((await device.observe()).presentation.session.user).toBeNull();
      expect(texts(await device.observe())).toContain('Email or password is incorrect');
      await device.perform('auth.password.edit', { value: 'Headless123!' });
      expect(texts(await device.observe())).not.toContain('Email or password is incorrect');
      world.hold('signInWithPassword');
      await device.perform('auth.email.submit');
      expect(await device.perform('auth.email.submit')).toEqual({ invoked: false, reason: 'disabled' });
      expect(await device.perform('auth.password.reveal')).toEqual({ invoked: false, reason: 'disabled' });
      await world.release('signInWithPassword');
      const signedIn = await world.waitFor(device, (value: any) => value.presentation.session.user?.id === LEADER && value.presentation.route.route === 'RoleSelect', 'successful sign in');
      expect(signedIn.presentation.session.user.name).toBe('Leader');
      expect(calls(world, 'signInWithPassword').map((call: any) => call.args[0].email)).toEqual(['leader@headless.test', 'leader@headless.test']);
    } finally { await world.close(); }
  });

  it.each([false, true])('completes profile hydration after email login with a saved nickname = %s', async saveNickname => {
    const world = new World();
    try {
      const device = await login(world);
      world.backend.profiles.get(LEADER).avatar_color = '#E0634A';
      world.backend.profiles.get(LEADER).created_at = '2025-01-01T00:00:00Z';
      world.hold('profiles', { phase: 'delivery', matches: (operation: { steps: unknown[][] }) => operation.steps[0]?.[0] === 'select' });
      await credentials(device);
      await device.perform('auth.email.submit');
      await world.advance(0);
      const loginReads = world.held.filter((item: { operation: { steps: unknown[][] } }) => item.operation.steps[0]?.[1] !== '*');
      expect(loginReads).toHaveLength(1);
      world.held = world.held.filter((item: unknown) => !loginReads.includes(item));
      for (const item of loginReads) world.respond(item, world.now);
      await world.settle();
      expect((await device.observe()).presentation.session.user.name).toBe('Leader');
      if (saveNickname) await device.perform('profile.nickname', { args: ['Moon'] });
      expect(world.held).toHaveLength(1);
      await world.release('profiles');
      expect((await device.observe()).presentation.session.user).toMatchObject({
        id: LEADER,
        name: saveNickname ? 'Moon' : 'Leader',
        avatarColor: '#E0634A',
        createdAt: '2025-01-01T00:00:00Z',
        provider: 'email',
      });
    } finally { await world.close(); }
  });

  it('keeps the first saved nickname when signup hydration finishes later', async () => {
    const world = new World();
    try {
      const device = await login(world);
      world.backend.configureAuth({ signUpConfirmation: true });
      world.hold('profiles', { phase: 'delivery', matches: (operation: { steps: unknown[][] }) => operation.steps[0]?.[0] === 'select' });
      await address(device, 'new-profile@headless.test');
      await device.perform('auth.signup.select');
      await device.perform('auth.password.edit', { value: 'Headless123!' });
      await device.perform('auth.email.submit');
      await world.advance(0);
      const registered = (await device.observe()).presentation.session.user;
      expect(registered).toMatchObject({ name: '', email: 'new-profile@headless.test' });
      expect(world.held).toHaveLength(1);
      await device.perform('profile.nickname', { args: ['Moon'] });
      await world.release('profiles');
      expect((await device.observe()).presentation.session.user).toMatchObject({
        id: registered.id, name: 'Moon', provider: 'email',
      });
      expect(world.backend.profiles.get(registered.id).nickname).toBe('Moon');
    } finally { await world.close(); }
  });

  it('cancels Apple, rejects a missing token and opens the app on the first successful exchange', async () => {
    if (platform !== 'ios') return;
    const world = new World();
    try {
      const device = await world.device({ id: 'app-apple', userId: null, platform, mode: 'app' });
      await world.waitFor(device, (value: any) => value.presentation.route.route === 'RoleSelect', 'signed out App');
      await launchLogin(device);
      await device.perform('auth.apple');
      await world.settle();
      expect((await device.observe()).presentation.session.user).toBeNull();
      await device.input({ kind: 'auth.configureNative', value: { apple: { result: {} } } });
      await device.perform('auth.apple');
      await world.settle();
      expect(calls(world, 'signInWithIdToken')).toEqual([]);
      expect((await device.observe()).presentation.session.user).toBeNull();
      world.backend.configureAuth({ idTokens: [{ provider: 'apple', token: 'apple-leader', userId: LEADER }] });
      await device.input({ kind: 'auth.configureNative', value: { apple: { result: { identityToken: 'apple-leader', fullName: { givenName: 'Apple', familyName: 'Traveler' } } } } });
      world.hold('signInWithIdToken');
      world.hold('profiles');
      await device.perform('auth.apple');
      await device.input({ kind: 'appState', value: 'inactive' });
      await world.release('signInWithIdToken');
      await device.input({ kind: 'appState', value: 'active' });
      const signedIn = await device.observe();
      expect(signedIn.actorId).toBe(LEADER);
      expect(signedIn.presentation.session.user?.id).toBe(LEADER);
      expect(signedIn.presentation.route.route).toBe('RoleSelect');
      expect(calls(world, 'signInWithIdToken')).toHaveLength(1);
      await world.waitFor(device, (value: any) => value.presentation.hosts.some((host: any) => host.testId === `team-card-${GROUP_ID}`), 'joined team card');
      await enterTeam(device);
      await world.waitFor(device, (value: any) => value.presentation.route.route === 'Map', 'Map while the Apple profile is pending');
      await world.release('profiles');
      await world.advance(0);
      const enriched = await world.waitFor(device, (value: any) => value.presentation.session.user?.name === 'Apple Traveler', 'Apple full name after profile bootstrap');
      expect(enriched.presentation.route.route).toBe('Map');
      expect(world.backend.profiles.get(LEADER).nickname).toBe('Apple Traveler');
      expect(world.backend.authUsers.get(LEADER).user_metadata.full_name).toBe('Apple Traveler');
      expect(calls(world, 'signInWithIdToken')[0].args[0]).toMatchObject({ provider: 'apple', token: 'apple-leader', nonce: expect.stringMatching(/^[a-f0-9-]{36}$/) });
    } finally { await world.close(); }
  });

  it('does not write a signed-out Apple account name to the next account', async () => {
    if (platform !== 'ios') return;
    const world = new World();
    try {
      const device = await world.device({ id: 'apple-account-switch', userId: null, platform, mode: 'app' });
      await world.waitFor(device, (value: any) => value.presentation.route.route === 'RoleSelect', 'signed out App');
      await launchLogin(device);
      world.backend.configureAuth({ idTokens: [{ provider: 'apple', token: 'apple-leader', userId: LEADER }] });
      await device.input({ kind: 'auth.configureNative', value: { apple: { result: { identityToken: 'apple-leader', fullName: { givenName: 'Apple', familyName: 'Traveler' } } } } });
      world.hold('profiles', { matches: (operation: any) => operation.userId === LEADER });
      await device.perform('auth.apple');
      await world.waitFor(device, (value: any) => value.presentation.session.user?.id === LEADER
        && value.presentation.route.route === 'RoleSelect', 'Apple session with profile pending');
      expect(world.held.some((item: any) => item.operation.name === 'profiles')).toBe(true);
      await device.perform('session.signout');
      await world.waitFor(device, (value: any) => value.presentation.route.route === 'RoleSelect'
        && value.presentation.session.user === null, 'explicit signout');
      await launchLogin(device);
      await credentials(device, 'peer@headless.test');
      await device.perform('auth.email.submit');
      await world.waitFor(device, (value: any) => value.presentation.session.user?.id === PEER
        && value.presentation.route.route === 'RoleSelect', 'next account');
      await world.release('profiles');
      await world.advance(0);
      expect(calls(world, 'updateUser')).toEqual([]);
      expect(world.backend.authUsers.get(PEER).user_metadata.full_name).toBeUndefined();
      const current = await device.observe();
      expect(current.presentation.session.user?.id).toBe(PEER);
      expect(current.presentation.route.route).toBe('RoleSelect');
    } finally { await world.close(); }
  });

  it('validates callback boundaries, consumes one recovery code and submits the recovered password', async () => {
    const world = new World();
    try {
      const device = await login(world);
      const redirect = await device.perform('auth.callback.beginAuthCallback', { args: ['recovery'] });
      const parsed = new URL(redirect);
      const pending = { state: parsed.searchParams.get('state'), kind: 'recovery', expiresAt: world.now + 60000 };
      const callback = `${redirect}&code=recover-leader`;
      for (const invalid of [callback.replace('https:', 'http:'), callback.replace(parsed.host, 'evil.test'), callback.replace('/auth/recovery', '/auth/callback'), `${callback}&state=duplicate`, `${callback}&code=duplicate`, `${callback}#token`, `${callback}&access_token=x`, `${callback}&refresh_token=x`, `${callback}&error=denied`, callback.replace(pending.state!, 'wrong')]) {
        expect(await device.perform('auth.callback.validateAuthCallback', { args: [invalid, pending, parsed.origin] })).toBeNull();
        expect(await device.perform('auth.callback.consumeAuthCallback', { args: [invalid] })).toBeNull();
      }
      expect(await device.perform('auth.callback.validateAuthCallback', { args: [callback, { ...pending, expiresAt: world.now }, parsed.origin] })).toBeNull();
      expect(calls(world, 'exchangeCodeForSession')).toEqual([]);
      world.backend.configureAuth({ codes: [{ code: 'recover-leader', type: 'recovery', userId: LEADER }] });
      await device.perform('auth.callback.consumeAuthCallback', { args: [callback] });
      await world.waitFor(device, (value: any) => value.presentation.session.isPasswordRecovery, 'accepted recovery callback');
      expect(await device.perform('auth.callback.consumeAuthCallback', { args: [callback] })).toBeNull();
      expect(calls(world, 'exchangeCodeForSession')).toHaveLength(1);
      await device.host.mount({ name: 'PasswordRecovery' });
      await device.perform('auth.recovery.password', { value: '  a   b ' });
      await device.perform('auth.recovery.confirm', { value: '  a   b ' });
      expect(await device.perform('auth.recovery.submit')).toEqual({ invoked: false, reason: 'disabled' });
      await device.perform('auth.recovery.password', { value: 'Changed123!' });
      await device.perform('auth.recovery.confirm', { value: 'mismatch' });
      expect(await device.perform('auth.recovery.submit')).toEqual({ invoked: false, reason: 'disabled' });
      await device.perform('auth.recovery.confirm', { value: 'Changed123!' });
      await device.perform('auth.recovery.reveal');
      expect(control(await device.observe(), 'recovery-password').secureTextEntry).toBe(false);
      world.backend.configureAuth({ errors: { updateUser: { code: 'NETWORK_ERROR', message: 'offline' } } });
      await device.perform('auth.recovery.submit');
      await world.settle();
      expect((await device.observe()).presentation.session.isPasswordRecovery).toBe(true);
      expect(control(await device.observe(), 'recovery-password').value).toBe('Changed123!');
      world.backend.configureAuth({ errors: {} });
      await device.perform('auth.recovery.submit');
      await world.waitFor(device, (value: any) => value.presentation.session.passwordRecoverySuccess, 'password update success');
      expect(world.backend.authAccounts.get(LEADER).password).toBe('Changed123!');
      await world.advance(1199);
      expect((await device.observe()).presentation.session.passwordRecoverySuccess).toBe(true);
      await world.advance(1);
      expect((await device.observe()).presentation.session.passwordRecoverySuccess).toBe(false);
    } finally { await world.close(); }
  });

  it('boots the real navigator from durable login state and removes protected routes after signout', async () => {
    const world = new World();
    try {
      const device = await world.device({ id: 'app-auth', userId: null, platform, screen: { name: 'Onboarding' } });
      await world.waitFor(device, (value: any) => value.presentation.preferences.ready && !value.presentation.session.initializing, 'onboarding pre-session app');
      await device.perform('onboarding.continue');
      await device.perform('onboarding.back');
      await device.perform('onboarding.skip');
      await world.settle();
      expect(await device.perform('onboarding.readOnboardingState')).toMatchObject({ completed: true });
      device.spec.mode = 'app';
      delete device.spec.screen;
      await device.restart();
      await world.waitFor(device, (value: any) => value.presentation.route.route === 'RoleSelect' && value.presentation.session.user === null, 'real logged-out initial route');
      await launchLogin(device);
      await credentials(device);
      await device.perform('auth.email.submit');
      await world.waitFor(device, (value: any) => value.presentation.route.route === 'RoleSelect' && value.presentation.session.user?.id === LEADER, 'real authenticated root route');
      await device.restart();
      await world.waitFor(device, (value: any) => value.presentation.route.route === 'RoleSelect' && value.presentation.session.user?.id === LEADER, 'real authenticated cold launch');
      await world.waitFor(device, (value: any) => value.presentation.hosts.some((host: any) => host.testId === `team-card-${GROUP_ID}`), 'returning team card');
      await enterTeam(device);
      await world.waitFor(device, (value: any) => value.presentation.route.route === 'Map'
        && value.presentation.session.membership?.group.id === GROUP_ID, 'selected team Map');
      const before = await device.observe();
      world.backend.configureAuth({ errors: { refreshSession: { status: 503, code: 'NETWORK_ERROR', message: 'Network request failed' } } });
      world.hold('refreshSession');
      for (const value of ['inactive', 'background', 'active']) await device.input({ kind: 'appState', value });
      await world.advance(0);
      expect(world.held.some((item: any) => item.operation.name === 'refreshSession')).toBe(true);
      expect((await device.observe()).presentation.route.routes).toEqual(before.presentation.route.routes);
      await world.release('refreshSession');
      const resumed = await device.observe();
      expect(resumed.pid).toBe(before.pid);
      expect(resumed.presentation.route.route).toBe('Map');
      expect(resumed.presentation.session.membership?.group.id).toBe(GROUP_ID);
      world.backend.configureAuth({ errors: {} });
      await device.restart();
      await world.waitFor(device, (value: any) => value.presentation.route.route === 'Map'
        && value.presentation.session.membership?.group.id === GROUP_ID, 'cold restart restores the selected team');
      await device.perform('session.signout');
      const signedOut = await world.waitFor(device, (value: any) => value.presentation.route.route === 'RoleSelect' && value.presentation.session.user === null, 'protected navigator closed after signout');
      expect(signedOut.presentation.route.routes.map((route: any) => route.name)).toEqual(['RoleSelect']);
      expect(signedOut.presentation.hosts.some((host: any) => host.testId === 'entry-welcome')).toBe(true);
    } finally { await world.close(); }
  });

  it('leaves Map for a real kick or deleted team when foreground recovery missed realtime', async () => {
    const world = new World();
    async function openMap(userId: string) {
      const device = await world.device({ id: userId, userId, platform, mode: 'app' });
      await world.waitFor(device, (value: any) => value.presentation.route.route === 'RoleSelect', 'team picker');
      await world.waitFor(device, (value: any) => value.presentation.hosts.some((host: any) => host.testId === `team-card-${GROUP_ID}`), 'joined team card');
      await enterTeam(device);
      await world.waitFor(device, (value: any) => value.presentation.route.route === 'Map'
        && value.presentation.session.membership?.group.id === GROUP_ID, 'selected team Map');
      device.realtime = false;
      await device.input({ kind: 'appState', value: 'background' });
      return device;
    }
    async function expectAccessLoss(device: any, userId: string) {
      await device.input({ kind: 'appState', value: 'active' });
      await world.advance(600);
      await world.advance(3_000);
      const home = await world.waitFor(device, (value: any) => value.presentation.route.route === 'RoleSelect'
        && value.presentation.session.membership === null, 'team access revoked');
      expect(home.presentation.session.user.id).toBe(userId);
      expect(calls(world, 'sync_group').some((call: any) => call.userId === userId
        && call.result?.error?.message === 'not_member')).toBe(true);
    }
    try {
      const peer = await openMap(PEER);
      const leader = await openMap(LEADER);
      expect(world.backend.execute('team-admin', {
        kind: 'rpc', name: 'kick_group_member', userId: LEADER,
        args: { p_group_id: GROUP_ID, p_user_id: PEER }, steps: [],
      }).error).toBeNull();
      await expectAccessLoss(peer, PEER);
      world.backend.groups.delete(GROUP_ID);
      world.backend.memberships = world.backend.memberships.filter((row: any) => row.group_id !== GROUP_ID);
      await expectAccessLoss(leader, LEADER);
    } finally { await world.close(); }
  });

});
