import type { MetadataRoute } from "next";

// Needed so iPhone/Android can "Add to Home Screen" and receive push.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "wacrm",
    short_name: "wacrm",
    start_url: "/inbox",
    display: "standalone",
    background_color: "#0f172a",
    theme_color: "#0f172a",
    icons: [{ src: "/icon", sizes: "any" }],
  };
}
