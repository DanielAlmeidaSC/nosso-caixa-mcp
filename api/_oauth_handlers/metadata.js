const { baseUrl } = require('../_oauth');
module.exports = (req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  if (req.method !== 'GET') return res.status(405).json({ error: 'method_not_allowed' });
  try {
    const issuer = baseUrl();
    return res.status(200).json({
      issuer, authorization_response_iss_parameter_supported: true,
      authorization_endpoint: issuer + '/api/oauth/authorize',
      token_endpoint: issuer + '/api/oauth/token',
      registration_endpoint: issuer + '/api/oauth/register',
      response_types_supported: ['code'], response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'],
      code_challenge_methods_supported: ['S256'], scopes_supported: ['finance:read', 'finance:write']
    });
  } catch (e) { return res.status(500).json({ error: 'server_configuration_error' }); }
};
