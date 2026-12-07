import { Navigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { LoginForm } from '@/components/auth/LoginForm';
import { useAuth } from '@/hooks/useAuth';

export function LoginPage() {
  const { t } = useTranslation();
  const { session } = useAuth();

  if (session) {
    // Bosh sahifa rolga qarab kabinetga yo‘naltiradi (HomeRedirect).
    return <Navigate to="/" replace />;
  }

  return (
    <>
            <h2 className="text-3xl font-bold tracking-tight short:sm:text-3xl tight:sm:text-2xl sm:text-4xl">{t('auth.title')}</h2>
      <p className="mt-3 text-sm leading-6 text-muted-foreground sm:text-base short:mt-2 tight:hidden">{t('auth.subtitle')}</p>

      <LoginForm />

      <p className="mt-7 text-sm leading-6 text-muted-foreground short:mt-4 short:text-xs tight:hidden">
        {t('auth.help')}{' '}
        <span className="font-medium text-primary">{t('auth.helpAdmin')}</span>
      </p>
    </>
  );
}
