"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Icon } from "@/components/icons";
import { useAuth } from "@/components/providers";
import { Spinner } from "@/components/ui";
import { authClient } from "@/lib/auth-client";

/** 内部账号：只允许这一个字母组合，其余必须是 11 位手机号 */
const ADMIN_ACCOUNT = "admin";

/** 演示账号提示只在非生产构建里显示；生产可用 NEXT_PUBLIC_SHOW_DEMO_HINT=true 强制打开 */
const SHOW_DEMO_HINT =
  process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_SHOW_DEMO_HINT !== "false";

/** 固定验证码提示只在开发构建出现：生产环境不会启用固定码 */
const SHOW_FIXED_CODE_HINT = process.env.NODE_ENV !== "production";

export default function LoginPage() {
  const router = useRouter();
  const { user, loading, refresh } = useAuth();

  const [account, setAccount] = useState("");
  const [code, setCode] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [sending, setSending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);
  const nextRef = useRef<string>("/");

  const isAdmin = account === ADMIN_ACCOUNT;
  const phoneValid = /^1[3-9]\d{9}$/.test(account);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const next = params.get("next");
    // 只接受站内绝对路径；排除 //evil.com 这类协议相对 URL（开放重定向）
    if (next && next.startsWith("/") && !next.startsWith("//")) nextRef.current = next;
  }, []);

  useEffect(() => {
    if (!loading && user) router.replace(nextRef.current);
  }, [loading, user, router]);

  useEffect(() => {
    if (countdown <= 0) return;
    const timer = window.setTimeout(() => setCountdown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown]);

  /**
   * 只接受两类输入：
   * - 纯数字（最多 11 位）
   * - 内部账号 "admin" 的逐字符前缀
   * 其他字母一律不进入输入框。
   */
  const handleAccountChange = (raw: string) => {
    const value = raw.replace(/\s/g, "").toLowerCase();
    if (value === "") {
      setAccount("");
      return;
    }
    if (/^\d+$/.test(value)) {
      setAccount(value.slice(0, 11));
      return;
    }
    if (ADMIN_ACCOUNT.startsWith(value)) {
      setAccount(value);
    }
  };

  const sendCode = async () => {
    setError(null);
    setHint(null);
    if (!phoneValid) {
      setError("请输入 11 位大陆手机号");
      return;
    }
    setSending(true);
    try {
      const { error: sendError } = await authClient.phoneNumber.sendOtp({
        phoneNumber: `+86${account}`,
      });
      if (sendError) {
        setError(sendError.message ?? "验证码发送失败");
        return;
      }
      setCountdown(60);
      setHint(
        SHOW_FIXED_CODE_HINT
          ? "验证码已发出。开发环境固定为 123456，可在服务端日志查看。"
          : "验证码已发出，请注意查收短信。",
      );
    } catch {
      setError("网络异常，请稍后重试");
    } finally {
      setSending(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (!isAdmin && !phoneValid) {
      setError("请输入 11 位手机号");
      return;
    }
    if (!isAdmin && !/^\d{6}$/.test(code)) {
      setError("请输入 6 位验证码");
      return;
    }
    if (!agreed) {
      setError("请先同意服务协议与隐私政策");
      return;
    }

    setSubmitting(true);
    try {
      if (isAdmin) {
        const response = await fetch("/api/v1/auth/admin-login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ account: ADMIN_ACCOUNT }),
        });
        const payload = await response.json();
        if (!response.ok || !payload?.ok) {
          setError(payload?.error?.message ?? "登录失败");
          return;
        }
        await refresh();
        router.replace(nextRef.current);
        return;
      }

      const { error: verifyError } = await authClient.phoneNumber.verify({
        phoneNumber: `+86${account}`,
        code,
      });

      if (verifyError) {
        setError(
          verifyError.status === 403
            ? "验证码错误次数过多，请重新获取"
            : (verifyError.message ?? "验证码不正确"),
        );
        return;
      }

      await refresh();
      router.replace(nextRef.current);
    } catch {
      setError("登录失败，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <section className="login-hero">
        <div className="brand">
          <span className="brand-mark">礼</span>
          <span className="brand-text">
            <span className="brand-name">礼尚往来</span>
            <span className="brand-sub">GIFTDEAL</span>
          </span>
        </div>
        <div className="login-hero-body">
          <h1 className="login-quote">一册往来，<br />记下每份心意。</h1>
          <p className="login-sub">和家人一起记礼金，查往来，安排回礼。</p>
        </div>
      </section>

      <section className="login-side">
        <form className="login-card" onSubmit={submit}>
          <div className="login-mobile-brand">
            <span className="brand-mark" style={{ width: 44, height: 44, fontSize: 22 }}>
              礼
            </span>
            <div className="brand-name" style={{ fontSize: 17 }}>
              礼尚往来
            </div>
          </div>

          <div>
            <h2 className="login-title">登录家庭账本</h2>
            <p className="login-desc">使用手机号登录，首次验证后自动创建账本</p>
          </div>

          <div className="field">
            <div className="row between">
              <span className="label">手机号码</span>
              {SHOW_DEMO_HINT && <span className="caption">演示账号 admin</span>}
            </div>
            <div className="input-affix">
              <span className="input-affix-prefix">
                {isAdmin ? <Icon name="users" size={15} /> : "+86"}
              </span>
              <input
                className={`input ${isAdmin ? "" : "mono"}`}
                inputMode={isAdmin ? "text" : "numeric"}
                maxLength={11}
                aria-label="手机号码"
                placeholder="13812348821"
                value={account}
                onChange={(event) => handleAccountChange(event.target.value)}
                autoComplete="username"
              />
            </div>
          </div>

          {isAdmin ? null : (
            <div className="field">
              <div className="row between">
                <span className="label">短信验证码</span>
                <span className="caption">6 位纯数字</span>
              </div>
              <div className="code-row">
                <input
                  className="input"
                  inputMode="numeric"
                  maxLength={6}
                  aria-label="短信验证码"
                  placeholder="••••••"
                  value={code}
                  onChange={(event) =>
                    setCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                />
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={sendCode}
                  disabled={sending || countdown > 0}
                  style={{ minWidth: 116 }}
                >
                  {sending ? <Spinner /> : countdown > 0 ? `重新获取 ${countdown}s` : "获取验证码"}
                </button>
              </div>
              {hint ? <span className="field-hint">{hint}</span> : null}
            </div>
          )}

          {error ? <div className="field-error">{error}</div> : null}

          <button type="submit" className="btn btn-primary btn-block" disabled={submitting}>
            {submitting ? <Spinner /> : <Icon name="arrowRight" size={16} />}
            {isAdmin ? "进入账本" : "立即登录 · 进入账本"}
          </button>

          <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>
            <input
              id="agree-legal"
              type="checkbox"
              checked={agreed}
              onChange={(event) => setAgreed(event.target.checked)}
              style={{ marginTop: 3, accentColor: "var(--primary-container)" }}
            />
            <span className="caption" style={{ lineHeight: 1.7 }}>
              <label htmlFor="agree-legal" style={{ cursor: "pointer" }}>
                我已阅读并同意
              </label>
              <Link
                href="/legal/terms"
                target="_blank"
                style={{ color: "var(--primary)" }}
              >
                《服务协议》
              </Link>
              与
              <Link
                href="/legal/privacy"
                target="_blank"
                style={{ color: "var(--primary)" }}
              >
                《隐私政策》
              </Link>
            </span>
          </div>

          <p className="login-foot">
            {SHOW_DEMO_HINT ? (
              <>
                手机演示：13800000001 / 123456
                <br />
              </>
            ) : null}
            礼尚往来 · 家庭礼金账本
          </p>
        </form>
      </section>
    </div>
  );
}
