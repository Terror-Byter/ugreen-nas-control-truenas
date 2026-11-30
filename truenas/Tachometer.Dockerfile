FROM --platform=$BUILDPLATFORM golang:1.27.3@sha256:e519d3b0a5b285e5aa53ab9eef02bc6bbb9cb04608389b743a136a9ce75f0d1e AS build
WORKDIR /src
COPY . .
RUN go test -tags truenas,testhooks -count=1 ./internal/fan ./internal/led/chip ./internal/mqtt ./internal/panel ./internal/led/ledctl
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -buildvcs=false -o /out/gt-tach ./cmd/gt-tach && \
    CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -tags truenas -trimpath -buildvcs=false -o /out/ugreen-nas ./cmd/ugreen-nas

FROM scratch
COPY --from=build /out/gt-tach /gt-tach
COPY --from=build /out/ugreen-nas /ugreen-nas
