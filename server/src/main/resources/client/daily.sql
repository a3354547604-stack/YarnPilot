SET hive.execution.engine=mr;
SET hive.exec.mode.local.auto=false;
SET hive.fetch.task.conversion=none;
SET hive.exec.submit.local.task.via.child=true;
SET hive.vectorized.execution.enabled=false;
SET hive.auto.convert.join=false;
SET hive.compute.query.using.stats=false;
SET hive.stats.autogather=false;
SET hive.exec.parallel=false;
SET mapreduce.job.reduces=1;
CREATE EXTERNAL TABLE raw_orders (order_id STRING, day_key STRING, category STRING, cents STRING, extra_field STRING)
ROW FORMAT DELIMITED FIELDS TERMINATED BY ',' STORED AS TEXTFILE LOCATION '${hivevar:input}';
CREATE EXTERNAL TABLE daily_totals(day_key STRING, cnt BIGINT, total BIGINT)
ROW FORMAT DELIMITED FIELDS TERMINATED BY '\t' STORED AS TEXTFILE LOCATION '${hivevar:stage}';
INSERT OVERWRITE TABLE daily_totals
 SELECT day_key, COUNT(*), SUM(CAST(cents AS BIGINT))
 FROM raw_orders
 WHERE extra_field IS NULL AND order_id RLIKE '^[A-Za-z0-9_-]+$' AND day_key RLIKE '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
 AND category RLIKE '^[A-Za-z0-9_-]+$' AND cents RLIKE '^[0-9]{1,12}$'
 GROUP BY day_key,category;
CREATE EXTERNAL TABLE final_totals(day_key STRING, cnt BIGINT, total BIGINT)
ROW FORMAT DELIMITED FIELDS TERMINATED BY '\t' STORED AS TEXTFILE LOCATION '${hivevar:output}';
INSERT OVERWRITE TABLE final_totals
 SELECT day_key, SUM(cnt), SUM(total) FROM daily_totals GROUP BY day_key;
