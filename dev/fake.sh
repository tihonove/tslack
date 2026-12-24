#!/bin/sh
# Запускает скрипт против `npm run fake-slack`: свой каталог данных и ничего настоящего.
slack="http://127.0.0.1:${FAKE_SLACK_PORT:-4310}"
export TSLACK_HOME=.home/fake
export TSLACK_SLACK_URL="$slack/api/"
export TSLACK_SLACK_WEB_URL="$slack/client"
export TSLACK_SLACK_TOKEN=xoxp-fake-ada
exec node "$@"
