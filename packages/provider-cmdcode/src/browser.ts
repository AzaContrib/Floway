// Command Code exposes no browser-side runtime helpers: its catalog, quota and
// OAuth parsing all run inside the gateway/provider runtime. The dashboard
// consumes the wire types through @floway-dev/gateway. Keep this entrypoint
// browser-safe and empty rather than leaking a node-only module into the web
// bundle.
export {};
