// Uses the pinned MCPize CLI's authenticated API helpers to publish reviewed text.
import { readFile } from 'node:fs/promises';
import { getValidToken } from '../node_modules/mcpize/dist/lib/auth.js';
import { getSupabaseUrl, getSupabaseAnonKey } from '../node_modules/mcpize/dist/lib/config.js';
import {
  getServerStatus, getServerSetupStatus, saveSEO, markServerAsFree,
  publishServer, updateServerListed,
} from '../node_modules/mcpize/dist/lib/api.js';

const { serverId } = JSON.parse(await readFile(new URL('../.mcpize/project.json', import.meta.url), 'utf8'));
const listing = JSON.parse(await readFile(new URL('../listing.json', import.meta.url), 'utf8'));
const before = await getServerStatus(serverId);
if (before.deployments[0]?.status !== 'success') throw new Error('A successful current deployment is required.');
const { auth_type, ...seo } = listing;
await saveSEO(serverId, seo);
// The CLI's update-server endpoint ignores auth_type. Update this owned row via
// the account API so the listing does not ask for a nonexistent developer key.
const token = await getValidToken();
if (!token) throw new Error('Sign in with mcpize login first.');
const authUrl = new URL('/rest/v1/servers', getSupabaseUrl());
authUrl.search = new URLSearchParams({ id: `eq.${serverId}`, select: 'id,auth_type' });
const authResponse = await fetch(authUrl, {
  method: 'PATCH',
  headers: {
    apikey: getSupabaseAnonKey(), Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json', Prefer: 'return=representation',
  },
  body: JSON.stringify({ auth_type }),
});
if (!authResponse.ok) throw new Error(`Listing authentication update failed (${authResponse.status}).`);
const updated = await authResponse.json();
if (updated.length !== 1 || updated[0].auth_type !== auth_type) throw new Error('Listing authentication update was not confirmed.');
await markServerAsFree(serverId);
await publishServer(serverId, true);
await updateServerListed(serverId, true);
const status = await getServerStatus(serverId);
console.log(JSON.stringify({ server: status.server, setup: await getServerSetupStatus(serverId) }, null, 2));
