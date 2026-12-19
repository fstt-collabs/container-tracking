# syntax=docker/dockerfile:1
ARG GO_IMAGE
ARG NODE_IMAGE
ARG FOUNDRY_IMAGE

FROM ${GO_IMAGE} AS go
FROM ${NODE_IMAGE} AS node
FROM ${FOUNDRY_IMAGE} AS foundry

FROM go AS air
ENV GOTOOLCHAIN=local
RUN --mount=type=cache,target=/root/.cache/go-build \
    --mount=type=cache,target=/go/pkg/mod \
    GOBIN=/usr/local/bin go install github.com/air-verse/air@v1.62.0

FROM go AS api
ARG HOST_UID
ARG HOST_GID
ENV GOTOOLCHAIN=local
COPY --from=air /usr/local/bin/air /usr/local/bin/air
RUN groupadd --non-unique --gid "$HOST_GID" dev \
    && useradd --non-unique --uid "$HOST_UID" --gid dev --create-home dev \
    && install -d -o dev -g dev /home/dev/.cache/go-build /home/dev/go \
      /home/dev/go/pkg /home/dev/go/pkg/mod
ENV HOME=/home/dev GOPATH=/home/dev/go
USER dev

FROM node AS web
ARG HOST_UID
ARG HOST_GID
RUN groupadd --non-unique --gid "$HOST_GID" dev \
    && useradd --non-unique --uid "$HOST_UID" --gid dev --create-home dev \
    && install -d -o dev -g dev /home/dev/.npm /workspace/apps/web/node_modules
ENV HOME=/home/dev
USER dev

FROM ubuntu:24.04 AS dev
ARG HOST_UID
ARG HOST_GID
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl gcc git just libatomic1 libc6-dev \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --non-unique --gid "$HOST_GID" dev \
    && useradd --non-unique --uid "$HOST_UID" --gid dev --create-home --shell /bin/bash dev \
    && install -d -o dev -g dev /home/dev/.npm /home/dev/.cache/go-build /home/dev/go \
      /home/dev/go/pkg /home/dev/go/pkg/mod /home/dev/.foundry /home/dev/.svm \
      /workspace/apps/web/node_modules
COPY --from=go /usr/local/go /usr/local/go
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
    && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx
COPY --from=foundry /usr/local/bin/forge /usr/local/bin/cast /usr/local/bin/anvil /usr/local/bin/
ENV HOME=/home/dev GOPATH=/home/dev/go GOTOOLCHAIN=local
ENV PATH=/usr/local/go/bin:$PATH
USER dev
