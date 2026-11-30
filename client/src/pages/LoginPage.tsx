import { useState, type FormEvent } from 'react';
import { Loader2, LogIn } from 'lucide-react';
import { ApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/form-controls';

/**
 * 登录页。
 *
 * 这里没有「注册」「忘记密码」——账号只能由管理员在服务器上手动建：
 *   npm -w server run user -- add 用户名
 * 密码忘了也一样，让管理员重置。
 */
export default function LoginPage() {
  const { login } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '登录失败，请检查网络');
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-[100dvh] w-full max-w-sm flex-col justify-center px-6">
      <div className="mb-7 text-center">
        <h1 className="font-serif text-[26px] font-semibold tracking-tight text-foreground">考研政治</h1>
        <p className="mt-1.5 text-meta text-muted-foreground">登录后继续你的刷题与背诵</p>
      </div>

      <form onSubmit={submit} className="space-y-3">
        <label className="block">
          <span className="mb-1.5 block text-meta font-medium text-muted-foreground">用户名</span>
          <Input
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            required
            autoFocus
            className="h-11 text-body"
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-meta font-medium text-muted-foreground">密码</span>
          <Input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            required
            className="h-11 text-body"
          />
        </label>

        {error ? (
          <p role="alert" className="rounded-lg bg-muted px-3 py-2 text-meta leading-5 text-foreground">
            {error}
          </p>
        ) : null}

        <Button type="submit" disabled={busy || !username || !password} className="h-11 w-full gap-1.5 font-semibold">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <LogIn className="size-4" strokeWidth={2} />}
          {busy ? '登录中…' : '登录'}
        </Button>
      </form>

      <p className="mt-6 text-center text-meta leading-5 text-muted-foreground">
        没有注册入口。账号需要管理员在服务器上手动添加：
        <br />
        <code className="mt-1 inline-block rounded bg-muted px-1.5 py-0.5 text-[11px]">npm -w server run user -- add 用户名</code>
      </p>
    </main>
  );
}
