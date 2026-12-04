// These example apps are deterministic fixtures. Require an explicit local gateway.
function fixtureOptions(service) {
  const endpoint = new URL(process.argv[2]);
  if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' || !endpoint.port ||
      endpoint.username || endpoint.password) {
    throw new Error('Provide a local fixture gateway (http://127.0.0.1:<port>)');
  }
  return { key: 'fixture-only', endpoint: endpoint.href, service, env: 'test', release: 'fixture', envSource: {} };
}
module.exports = { fixtureOptions };
