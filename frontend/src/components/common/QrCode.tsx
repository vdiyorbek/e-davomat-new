import { useMemo } from 'react';
import qrcode from 'qrcode-generator';

/** QR kod (SVG): matn brauzerda yaratiladi, serverga yuborilmaydi. Oq fon — skanerlash uchun. */
export function QrCode({ value, label, size = 192 }: { value: string; label: string; size?: number }) {
    const svg = useMemo(() => {
        const qr = qrcode(0, 'M');
        qr.addData(value);
        qr.make();
        return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    }, [value]);
    return (
        <div
            role="img"
            aria-label={label}
            className="mx-auto rounded-xl bg-white p-2 shadow-sm [&>svg]:size-full"
            style={{ width: size, height: size }}
            dangerouslySetInnerHTML={{ __html: svg }}
        />
    );
}
