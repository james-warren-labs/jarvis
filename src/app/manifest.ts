import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "J.A.R.V.I.S — Voice AI Assistant",
    short_name: "J.A.R.V.I.S",
    description:
      "Talk to JARVIS, powered by Google Gemini. Voice assistant with web search, tasks, notes, timers, and memory.",
    start_url: "/",
    display: "standalone",
    background_color: "#02060d",
    theme_color: "#02060d",
    orientation: "any",
    // Share anything into JARVIS: /share forwards the payload to the console.
    share_target: {
      action: "/share",
      method: "GET",
      params: {
        title: "title",
        text: "text",
        url: "url",
      },
    },
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
