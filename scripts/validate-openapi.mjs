import SwaggerParser from "@apidevtools/swagger-parser";

const spec = await SwaggerParser.validate("openapi.json", { resolve: { external: false } });
console.log("Validated OpenAPI", spec.openapi, "with", Object.keys(spec.paths).length, "paths");
