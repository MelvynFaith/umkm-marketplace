import { configuration, exampleQuery, showEndpoint, showError } from "./common";
configuration()
  .then((config) => {
    showEndpoint("auth-endpoint", config.authUrl);
    showEndpoint("catalog-endpoint", config.catalogUrl);
    const query = document.getElementById("example-query");
    if (query) query.textContent = exampleQuery;
  })
  .catch(showError);
