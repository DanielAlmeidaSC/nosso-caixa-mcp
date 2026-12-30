const { baseUrl, resourceUri } = require('../_oauth');
module.exports = (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  if (req.method !== 'GET') return res.status(405).json({ error: 'method_not_allowed' });
  try {
    return res.status(200).json({
      resource: resourceUri(), authorization_servers: [baseUrl()],
      scopes_supported: ['finance:read', 'finance:write'], resource_documentation: baseUrl() + '/MCP.md'
    });
  } catch (e) { return res.status(500).json({ error: 'server_configuration_error' }); }
};
