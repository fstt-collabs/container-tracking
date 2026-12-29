# syntax=docker/dockerfile:1
ARG GO_IMAGE
ARG NODE_IMAGE

FROM ${GO_IMAGE} AS api-build
ENV GOTOOLCHAIN=local CGO_ENABLED=0
WORKDIR /src
COPY apps/api/go.mod apps/api/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY apps/api/main.go ./
COPY apps/api/internal/ ./internal/
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    go build -trimpath -o /out/portline-api .

FROM api-build AS validator-build
COPY apps/api/cmd/portline-validator/ ./cmd/portline-validator/
RUN --mount=type=cache,target=/go/pkg/mod \
    --mount=type=cache,target=/root/.cache/go-build \
    go build -trimpath -o /out/portline-validator ./cmd/portline-validator

FROM alpine:3.24 AS demo-validator
COPY --from=validator-build /out/portline-validator /usr/local/bin/portline-validator
USER 65534:65534
CMD ["portline-validator", "run", "-config", "/config/node.json"]

FROM alpine:3.24 AS organization-api
COPY --from=api-build /out/portline-api /usr/local/bin/portline-api
USER 65534:65534
CMD ["portline-api"]

FROM ${NODE_IMAGE} AS web-build
WORKDIR /src
COPY apps/web/package.json apps/web/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY apps/web/ ./
RUN npm run build

FROM nginx:1.28-alpine AS organization-web
RUN sed -i '/^worker_processes /c\worker_processes 1;' /etc/nginx/nginx.conf
COPY --from=web-build /src/build/client/ /usr/share/nginx/html/
COPY docker/organizations-nginx.conf.template /etc/nginx/templates/default.conf.template
