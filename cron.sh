#!/bin/bash
# Stocker — crontab entries for live trading pipeline
#
# Add to crontab with: crontab -e
#
# All times are IST (UTC+5:30). Cron runs in UTC, so subtract 5:30 from each IST time.
#   IST 09:10 = UTC 03:40
#   IST 09:30 = UTC 04:00
#   IST 16:15 = UTC 10:45
#   IST 17:00 = UTC 11:30
#   IST 17:30 = UTC 12:00  (Friday only)
#
# Replace /path/to/stocker-app with the absolute path to your installation.
# Ensure node and npx are on PATH for the cron user (add PATH= line if needed).
#
# To install:
#   1. chmod +x cron.sh
#   2. crontab -e
#   3. Paste the lines below (uncommented) into your crontab

# 40 3  * * 1-5  cd /path/to/stocker-app && npx tsx server/scripts/checkPreMarketGap.ts >> logs/premarket.log 2>&1
# 0  4  * * 1-5  cd /path/to/stocker-app && npx tsx src/cron/dailyRunner.ts >> logs/daily.log 2>&1
# 45 10 * * 1-5  cd /path/to/stocker-app && npx tsx src/cron/eodChecker.ts >> logs/eod.log 2>&1
# 30 11 * * 1-5  cd /path/to/stocker-app && npx tsx src/cron/postMortem.ts >> logs/postmortem.log 2>&1
# 0  12 * * 5    cd /path/to/stocker-app && npx tsx src/cron/weeklyReview.ts >> logs/weekly.log 2>&1
