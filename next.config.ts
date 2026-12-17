import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Локальное демо: без телеметрии внешних сервисов, без публичного деплоя.
  poweredByHeader: false,
};

export default nextConfig;
