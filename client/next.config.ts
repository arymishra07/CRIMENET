import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { resolveBackendUrl } from "./lib/config/backend-url";
import { readPublicEnv } from "./lib/config/env";
import { contentPolicy } from "./lib/config/own-hosts";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const apiUrl = resolveBackendUrl(process.env.BACKEND_URL);
const { mapTilesUrl, inBoundaryHosts } = readPublicEnv();

const nextConfig: NextConfig = {
    // Self-contained server bundle (.next/standalone) used by the Dockerfile.
    output: "standalone",
    // The type check takes more memory than the rest of the build. `scripts/dev-up.sh` leaves it out where Docker has too little;
    // `bun run typecheck` and every other build still make it.
    typescript: { ignoreBuildErrors: process.env.BUILD_WITHOUT_TYPE_CHECK === "true" },
    // Only for `next dev` and `next start`: in the image front-door/ passes /api on, without these limits. Next keeps such a body in memory.
    experimental: { proxyClientMaxBodySize: "110mb", proxyTimeout: 330_000 },
    async headers() {
        return [
            {
                // The API answers with headers of its own.
                source: "/((?!api/).*)",
                headers: [{ key: "Content-Security-Policy", value: contentPolicy(mapTilesUrl, inBoundaryHosts) }],
            },
        ];
    },
    async rewrites() {
        return [
            {
                source: "/api/:path*",
                destination: `${apiUrl}/api/:path*`,
            },
        ];
    },
};

export default withNextIntl(nextConfig);
