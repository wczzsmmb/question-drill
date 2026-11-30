import { useState, type FormEvent } from 'react';
import { Loader2, LogIn } from 'lucide-react';
import { ApiError } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Button } from '../components/ui/button';
import { Field, Input } from '../components/ui/form-controls';

/**
 * 登录页。
 *
 * 这里没有「注册」「忘记密码」——账号只能由管理员在服务器上手动建：
 *   npm -w server run user -- add 用户名
 * 密码忘了也一样，让管理员重置。
 *
 * 登录一次能管很久（Cookie 400 天且会滑动续期），日常用不到这页。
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
    <main className="flex min-h-[100dvh] flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-[400px] rounded-2xl border border-border bg-card px-6 py-9 shadow-[0_1px_2px_rgb(20_20_25/0.04),0_24px_50px_-32px_rgb(20_20_25/0.35)] sm:px-8 sm:py-10">
        <div className="flex flex-col items-center text-center">
          <img src="/logo.svg" alt="" className="size-14" />
          <h1 className="mt-2.5 font-serif text-[22px] font-semibold leading-tight tracking-tight text-foreground">
            刷题 <span className="mx-0.5 font-normal text-muted-foreground/60">·</span> Question Drill
          </h1>
          <p className="mt-2 text-meta leading-5 text-muted-foreground">登录后继续你的刷题与背诵</p>
        </div>

        <form onSubmit={submit} className="mt-7 space-y-4">
          <Field label="账号">
            <Input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              autoFocus
              aria-label="账号"
              className="h-11"
            />
          </Field>

          <Field label="密码">
            <Input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="current-password"
              required
              aria-label="密码"
              className="h-11"
            />
          </Field>

          {error ? (
            <p role="alert" className="rounded-lg bg-destructive-soft px-3 py-2 text-meta leading-5 text-destructive">
              {error}
            </p>
          ) : null}

          <Button
            type="submit"
            size="lg"
            disabled={busy || !username.trim() || !password}
            className="h-11 w-full gap-1.5 font-semibold"
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <LogIn className="size-4" strokeWidth={2} />}
            {busy ? '登录中…' : '登录'}
          </Button>
        </form>
      </div>

      <p className="mt-5 max-w-[400px] text-center text-[12px] leading-5 text-muted-foreground/90">
        没有注册入口，账号需要管理员在服务器上手动添加
        <br />
        <code className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
          npm -w server run user -- add 用户名
        </code>
      </p>
    </main>
  );
}
