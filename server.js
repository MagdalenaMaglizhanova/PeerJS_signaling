const http = require("node:http");
const express = require("express");
const cors = require("cors");
const { ExpressPeerServer } = require("peer");

const app = express();
const server = http.createServer(app);
const clients = new Map();
const ringing = new Map();
const peerServer = ExpressPeerServer(server, {
  path: "/",
  proxied: true,
  allow_discovery: false,
});

app.use(cors());
app.use("/peerjs", peerServer);
app.get("/", (_req, res) => res.json({
  status: "online",
  message: "PeerJS Signaling Server is running",
  timestamp: new Date().toISOString(),
  endpoints: { peerjs: "/peerjs", stats: "/stats" },
}));
app.get("/stats", (_req, res) => {
  res.set("Cache-Control", "no-store").json({
    connections: clients.size,
    ringing: ringing.size,
    uptime: process.uptime(),
    timestamp: new Date().toISOString(),
  });
});

function clearOffer(from, to, id) {
  const offer = ringing.get(from);
  if (offer && offer.to === to && offer.id === id) {
    clearTimeout(offer.timer);
    ringing.delete(from);
  }
}

peerServer.on("connection", client => clients.set(client.getId(), client));
peerServer.on("disconnect", client => {
  const id = client.getId();
  if (clients.get(id) !== client) return;
  clients.delete(id);
  for (const [from, offer] of ringing) {
    if (from === id || offer.to === id) clearOffer(from, offer.to, offer.id);
  }
});

// Observe the existing PeerJS protocol. One outgoing call per teacher client.
// Never store SDP, ICE candidates, caller names or WebSocket URLs.
peerServer.on("message", (client, { type, dst, payload }) => {
  const from = client.getId();
  if (!payload || !clients.has(dst) || clients.get(from) !== client) return;
  if (type === "ANSWER" && payload.type === "media") {
    clearOffer(dst, from, payload.connectionId);
  } else if (type === "OFFER" && payload.type === "data" &&
             payload.label === "magcommunity-call-end") {
    const id = payload.metadata?.id;
    clearOffer(from, dst, id);
    clearOffer(dst, from, id);
  } else if (type === "OFFER" && payload.type === "media") {
    const id = payload.connectionId;
    if (typeof id !== "string" || !id || id.length > 256) return;
    clearTimeout(ringing.get(from)?.timer);
    const timer = setTimeout(() => clearOffer(from, dst, id), 45000);
    ringing.set(from, { to: dst, id, timer });
  }
});
peerServer.on("error", () => console.error("PeerJS signaling error"));

const port = Number(process.env.PORT ?? 3001);
server.listen(port, process.env.HOST || "0.0.0.0", () => {
  console.log("PeerJS listening on port", server.address().port);
  process.send?.({ port: server.address().port });
});
