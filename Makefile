# Needs only Node 18 or newer. Nothing to install.
# No Node? Open dist/shadebell.html in a browser, or run:
#   python3 -m http.server 8080 --bind 127.0.0.1 --directory app

.PHONY: start test eval build clean

start:
	node server.mjs

test:
	node --test tests/*.test.mjs

eval:
	node eval/run.mjs

# Regenerates the weather module from the committed NOAA extract, then the single-file app.
build:
	node scripts/build-weather.mjs
	node scripts/build-single.mjs

clean:
	rm -rf dist
