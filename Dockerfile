# syntax=docker/dockerfile:1.7

ARG NODE_IMAGE=node:22-trixie-slim

# ---------------------------------------------------------------------------
# ImageMagick 7
#
# Debian 13 (trixie) ships ImageMagick 6, so IM7 is built from source against
# the distro's libheif, libjxl and libraw. The build fails if any required
# delegate or format is missing.
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS im-builder

ARG IM_VERSION=7.1.2-36
ARG IM_SHA256=5ba807e38a6bcb7c3c96a166485e270c5017aaa6b166f0440dc4b2badf6e6167

ENV DEBIAN_FRONTEND=noninteractive

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o Acquire::Retries=5 update \
    && apt-get -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o Acquire::Retries=5 install -y --no-install-recommends \
      build-essential ca-certificates curl pkg-config \
      libheif-dev libheif-plugin-libde265 libheif-plugin-dav1d \
      libheif-plugin-aomdec libheif-plugin-aomenc libheif-plugin-x265 \
      libjxl-dev libraw-dev \
      libwebp-dev libtiff-dev liblcms2-dev librsvg2-dev libopenjp2-7-dev \
      libpng-dev libjpeg62-turbo-dev libgif-dev libxml2-dev zlib1g-dev \
      libbz2-dev libltdl-dev libfftw3-dev libfontconfig1-dev libfreetype-dev \
    && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL \
      "https://github.com/ImageMagick/ImageMagick/archive/refs/tags/${IM_VERSION}.tar.gz" \
      -o /tmp/im.tar.gz \
    && echo "${IM_SHA256}  /tmp/im.tar.gz" | sha256sum -c - \
    && mkdir -p /tmp/im \
    && tar -xzf /tmp/im.tar.gz -C /tmp/im --strip-components=1

WORKDIR /tmp/im

RUN ./configure \
      --prefix=/usr/local \
      --disable-docs \
      --disable-static \
      --without-x \
      --with-modules=no \
      --with-perl=no \
      --with-magick-plus-plus=no \
      --with-heic=yes \
      --with-jxl=yes \
      --with-raw=yes \
      --with-rsvg=yes \
      --with-webp=yes \
      --with-tiff=yes \
      --with-lcms=yes \
      --with-openjp2=yes \
      --with-gslib=no \
    && make -j"$(nproc)" \
    && make install \
    && ldconfig \
    && rm -rf /tmp/im /tmp/im.tar.gz

COPY scripts/verify-im.sh /usr/local/bin/verify-im.sh
COPY scripts/fixtures /opt/openpic/fixtures

# x265 is only installed in this builder stage so a tiny HEIC fixture can be
# generated for the runtime decode check. The runtime does not ship x265.
# Fixtures are generated before the policy file is copied so the build can use
# ImageMagick's gradient pseudo-coder; the runtime itself never allows it.
RUN chmod +x /usr/local/bin/verify-im.sh \
    && mkdir -p /opt/openpic/fixtures \
    && magick -size 64x64 gradient:red-blue /opt/openpic/fixtures/sample.png \
    && magick /opt/openpic/fixtures/sample.png -quality 80 /opt/openpic/fixtures/sample.heic

COPY config/policy.xml /usr/local/etc/ImageMagick-7/policy.xml

RUN HEIC_FIXTURE=/opt/openpic/fixtures/sample.heic \
    SAMPLE_PNG=/opt/openpic/fixtures/sample.png \
    DNG_FIXTURE=/opt/openpic/fixtures/sample.dng \
    verify-im.sh

# ---------------------------------------------------------------------------
# Node dependencies and TypeScript build
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,id=openpic-npm-app,target=/root/.npm,sharing=locked \
    npm ci --fetch-retries=5 --fetch-retry-mintimeout=10000 --fetch-retry-maxtimeout=60000

COPY tsconfig.base.json tsconfig.json tsconfig.test.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ---------------------------------------------------------------------------
# Frontend build
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS web-build

WORKDIR /web

COPY web/package.json web/package-lock.json ./
RUN --mount=type=cache,id=openpic-npm-web,target=/root/.npm,sharing=locked \
    npm ci --fetch-retries=5 --fetch-retry-mintimeout=10000 --fetch-retry-maxtimeout=60000

COPY web/ ./
RUN npm run build

# ---------------------------------------------------------------------------
# Runtime
# ---------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime

ARG APP_VERSION=1.0.0

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATA_DIR=/data \
    APP_VERSION=${APP_VERSION} \
    HOME=/tmp \
    MAGICK_TEMPORARY_PATH=/tmp

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o Acquire::Retries=5 update \
    && apt-get -o Acquire::http::Timeout=30 -o Acquire::https::Timeout=30 -o Acquire::Retries=5 install -y --no-install-recommends \
      ca-certificates tini \
      libheif1 libheif-plugin-libde265 libheif-plugin-dav1d \
      libheif-plugin-aomdec libheif-plugin-aomenc \
      libjxl0.11 libraw23t64 \
      libwebp7 libwebpmux3 libwebpdemux2 libtiff6 liblcms2-2 librsvg2-2 libopenjp2-7 \
      libpng16-16t64 libjpeg62-turbo libgif7 libxml2 libbz2-1.0 libltdl7 \
      libfftw3-double3 libfontconfig1 libfreetype6 fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

COPY --from=im-builder /usr/local /usr/local
COPY --from=im-builder /opt/openpic/fixtures /opt/openpic/fixtures

COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/dist /app/dist
COPY --from=web-build /public /app/public

COPY package.json /app/package.json
COPY scripts /app/scripts

RUN echo "/usr/local/lib" > /etc/ld.so.conf.d/openpic.conf \
    && ldconfig \
    && groupadd --gid 10001 openpic \
    && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin openpic \
    && mkdir -p /data/uploads /data/results /data/tmp \
    && chown -R openpic:openpic /data \
    && chmod +x /app/scripts/*.sh \
    && HEIC_FIXTURE=/opt/openpic/fixtures/sample.heic \
       SAMPLE_PNG=/opt/openpic/fixtures/sample.png \
       DNG_FIXTURE=/opt/openpic/fixtures/sample.dng \
       /app/scripts/verify-im.sh

USER openpic
WORKDIR /app

EXPOSE 3000
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

LABEL org.opencontainers.image.source="https://github.com/calz-openslops/openpic" \
      org.opencontainers.image.description="Self-hosted image conversion, compression, batch processing, and background removal service & API" \
      org.opencontainers.image.licenses="MIT"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/server.js"]
