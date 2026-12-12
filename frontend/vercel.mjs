const backendUrl = process.env.BACKEND_URL?.trim();
if (!backendUrl) {
  throw new Error("Set BACKEND_URL to the backend project's HTTPS URL.");
}

const backend = new URL(backendUrl);
if (backend.protocol !== "https:" || backend.href !== backend.origin + "/") {
  throw new Error("BACKEND_URL must be an HTTPS origin without a path or query.");
}

export const config = {
  framework: "vite",
  installCommand: "npm ci",
  buildCommand: "npm run build",
  outputDirectory: "dist",
  git: {
    deploymentEnabled: {
      frontend: false,
      main: false,
    },
  },
  rewrites: [
    {
      source: "/api/:path*",
      destination: backend.origin + "/api/:path*",
    },
  ],
};
