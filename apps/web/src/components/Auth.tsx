import { useState } from 'react';
import { AuthResponseSchema, LoginRequestSchema, RegisterRequestSchema, type AuthResponse } from '@devdocs/shared';
import { createApi } from '../lib/api';
import { useAction } from '../lib/requests';
import { Brand, ErrorNotice } from './ui';

const publicApi = createApi();

export function Auth({ onSession, notice }: { onSession: (session: AuthResponse) => void; notice: string }) {
  const [register, setRegister] = useState(false);
  return <main className="auth-layout">
    <section className="auth-intro">
      <Brand />
      <div><h1>Your engineering knowledge, in one workspace.</h1>
        <p>Bring technical documents and public repositories together for your team.</p></div>
    </section>
    <section className="auth-form">
      <h2>{register ? 'Create an account' : 'Sign in'}</h2>
      <ErrorNotice message={notice} />
      <AuthForm key={String(register)} register={register} onSession={onSession} />
      <button className="text-button" onClick={() => setRegister(!register)}>
        {register ? 'Already have an account? Sign in' : 'New to DevDocs? Create an account'}
      </button>
    </section>
  </main>;
}

function AuthForm({ register, onSession }: { register: boolean; onSession: (session: AuthResponse) => void }) {
  const action = useAction();
  return <form className="form" onSubmit={(event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    void action.run(async (signal) => {
      const result = (register ? RegisterRequestSchema : LoginRequestSchema).safeParse(data);
      if (!result.success) throw new Error(result.error.issues[0]?.message);
      return AuthResponseSchema.parse(await publicApi(register ? '/auth/register' : '/auth/login', {
        method: 'POST', body: result.data, signal,
      }));
    }, onSession);
  }}>
    <label>Email<input name="email" type="email" autoComplete="email" required /></label>
    <label>Password<input name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'}
      minLength={register ? 8 : undefined} maxLength={register ? 128 : undefined} required /></label>
    <ErrorNotice message={action.error} />
    <button className="button primary" disabled={action.pending}>
      {action.pending ? 'Please wait…' : register ? 'Create account' : 'Sign in'}
    </button>
  </form>;
}
