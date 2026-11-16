const methods = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head', 'trace'];

// Each contract owns its components, even when their short names match.
export function combineOpenApi(sources, gatewayUrl) {
  const result = {
    openapi: '3.0.3',
    info: {
      title: 'Marketplace UMKM - Auth, Order dan Payment', version: '1.0.0',
      description: 'Kontrak REST gabungan. Ketersediaan kontrak tidak membuktikan layanan sudah aktif. Pembayaran memerlukan deployment Payment dan konfigurasi Midtrans Sandbox.',
    },
    servers: gatewayUrl ? [{ url: gatewayUrl, description: 'API Gateway' }] : sources[0].spec.servers,
    tags: [], paths: {}, components: {},
  };
  for (const { name, spec: source } of sources) {
    if (source.openapi !== '3.0.3' || !source.paths || !source.servers?.length)
      throw new Error(`Invalid ${name} OpenAPI source`);
    const prefix = name[0].toUpperCase() + name.slice(1);
    const spec = structuredClone(source);
    function rewrite(value) {
      if (!value || typeof value !== 'object') return;
      if (typeof value.$ref === 'string') {
        const match = value.$ref.match(/^#\/components\/([^/]+)\/([^/]+)(.*)$/);
        if (!match) throw new Error(`Unsupported reference: ${value.$ref}`);
        value.$ref = `#/components/${match[1]}/${prefix}_${match[2]}${match[3]}`;
      }
      if (value.discriminator?.mapping) {
        for (const [key, ref] of Object.entries(value.discriminator.mapping)) {
          const holder = { $ref: ref }; rewrite(holder); value.discriminator.mapping[key] = holder.$ref;
        }
      }
      Object.values(value).forEach(rewrite);
    }
    rewrite(spec);
    const security = requirements => requirements.map(row => Object.fromEntries(
      Object.entries(row).map(([key, scopes]) => [`${prefix}_${key}`, scopes]),
    ));
    for (const tag of spec.tags || []) {
      if (!result.tags.some(existing => existing.name === tag.name)) result.tags.push(tag);
    }
    for (const [originalPath, item] of Object.entries(spec.paths)) {
      if (gatewayUrl && name === 'auth' && originalPath === '/') continue;
      let path = originalPath;
      if (name === 'auth' && originalPath === '/health') path = gatewayUrl ? '/auth/health' : '/health';
      else if (name === 'payment' && originalPath === '/health') path = '/payments/health';
      if (result.paths[path]) throw new Error(`Duplicate API path: ${path}`);
      for (const method of methods) {
        if (!item[method]) continue;
        const operation = item[method];
        operation.security = security(operation.security ?? spec.security ?? []);
        if (!gatewayUrl) operation.servers = operation.servers ?? item.servers ?? spec.servers;
        else delete operation.servers;
      }
      if (gatewayUrl) delete item.servers;
      result.paths[path] = item;
    }
    for (const [section, entries] of Object.entries(spec.components || {})) {
      result.components[section] ??= {};
      for (const [key, value] of Object.entries(entries)) result.components[section][`${prefix}_${key}`] = value;
    }
  }
  const ids = Object.values(result.paths).flatMap(item => methods.filter(method => item[method]).map(method => item[method].operationId));
  if (ids.some(id => !id) || new Set(ids).size !== ids.length) throw new Error('Missing or duplicate operationId');
  return result;
}
