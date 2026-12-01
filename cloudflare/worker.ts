import {dropbox} from './dropbox';
import {relay} from './relay.mjs';
import {handleGoogle} from './google';
export {AgentRelay} from './relay.mjs';
export default {async fetch(request, env) {
  const path = new URL(request.url).pathname;
  if (path === '/.well-known/agent.json') return Response.json({name:'CLF Diagrams',inTab:"window.DiagramAgent.execute({action:'schema'})",relay:'/api/agent',mcp:'/mcp',instructions:'Use the supplied session and app-command. Read schema, then read the current diagram. Edits require its revision. Collect pending commands with app-result.'});
  if(path === '/mcp' || path.startsWith('/api/agent')) return relay(request,env);
  if(path.startsWith('/api/dropbox/')) return dropbox(request,env);
  if(path.startsWith('/api/google/')) return handleGoogle(request,env);
  return env.ASSETS.fetch(request);
}}
