import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Локальное демо: без телеметрии внешних сервисов, без публичного деплоя.
  poweredByHeader: false,
  // Файлы выгрузок (1С, статусы отчётов) — до 2 МБ, плюс запас на служебные поля формы.
  experimental: { serverActions: { bodySizeLimit: "3mb" } },
};

export default nextConfig;
