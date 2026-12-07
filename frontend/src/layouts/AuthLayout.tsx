import { Outlet } from 'react-router';

import { BrandPanel } from '@/components/auth/BrandPanel';
import { LanguageSwitcher } from '@/components/common/LanguageSwitcher';
import { ThemeToggle } from '@/components/common/ThemeToggle';
import { Brand } from './Brand';

/**
 * Kirish sahifasi: chapda to‘q ko‘k brend paneli (tizim g‘oyasi, O‘zbekiston xaritasi fonida),
 * o‘ngda toza kirish formasi. Bitta ekranga sig‘adi; telefon va planshetda faqat forma.
 */
export function AuthLayout() {
    return (
        <main className="grid min-h-svh bg-background text-foreground lg:fit:h-svh lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <BrandPanel />

            <section className="paper flex min-h-0 flex-col px-5 py-5 sm:px-10 lg:px-12 xl:px-20 short:py-4">
                <header className="flex shrink-0 items-center justify-between gap-3">
                    <div className="lg:invisible">
                        <Brand compact />
                    </div>
                    <div className="flex items-center gap-2">
                        <LanguageSwitcher />
                        <ThemeToggle />
                    </div>
                </header>

                <div className="flex min-h-0 flex-1 items-center justify-center py-6 short:py-3">
                    <div className="w-full max-w-md">
                        <Outlet />
                    </div>
                </div>
            </section>
        </main>
    );
}
