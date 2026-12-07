/**
 * Node.js ning libuv oqimlar havzasi (standart 4 ta) fayl o‘qish, kriptografiya (argon2/pbkdf2), DNS va
 * `sharp` (rasm kodlash) uchun umumiy. Rasm kodlash (mozjpeg) havzani to‘ldirib qo‘ysa, login, fayl o‘qish
 * va boshqa so‘rovlar navbatda kutib API «qotib qolgandek» bo‘ladi. Shuning uchun havzani kattalashtiramiz.
 *
 * Bu fayl kirish nuqtalarida BIRINCHI import bo‘lishi kerak (havza birinchi ishlatilishidan oldin).
 * `UV_THREADPOOL_SIZE` .env/pm2 da berilgan bo‘lsa, shu qiymat ishlatiladi.
 */
if (!process.env.UV_THREADPOOL_SIZE) {
  process.env.UV_THREADPOOL_SIZE = '16';
}

export {};
