-include .env
export

# Own variable (not PORT) so a globally exported PORT does not hijack the dev server.
SERVE_PORT ?= 11080

.PHONY: clean build fetch generate site serve test local report report-generate upload report-upload

local: clean site serve

clean:
	rm -rf dist site

build:
	npx tsc

fetch: build
	node dist/fetch.js

generate: build
	node dist/generate.js

site: build fetch generate

serve:
	python3 -m http.server $(SERVE_PORT) -d site

test:
	npx vitest run

report-generate: build
	node dist/report.js

report: build fetch report-generate
	open site/report.html

upload: build
	node dist/upload.js

report-upload: build fetch report-generate upload
