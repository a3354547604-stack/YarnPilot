#!/usr/bin/env bash
# Provision only the dedicated lab client. The private login key stays on the host.
set -euo pipefail
prefix=${LAB_NAME:-yp-lab}
port=${SSH_PORT:-12222}
[[ $prefix =~ ^[a-z][a-z0-9-]*$ && $port =~ ^[0-9]+$ && -s $1 ]] || exit 2
cd "$(dirname "$0")"
label=dev.yarnpilot.lab
client=$prefix-client
owned() { [[ $(docker inspect -f '{{index .Config.Labels "dev.yarnpilot.lab"}}' "$1") == "$prefix" ]]; }
owned "$prefix-master"
if docker container inspect "$client" >/dev/null 2>&1; then
  owned "$client"
  docker start "$client" >/dev/null
else
  docker run -d --name "$client" --network "$prefix" --hostname "$client" --init \
    --label "$label=$prefix" -p "127.0.0.1:$port:2222" \
    --mount "type=bind,src=$PWD,dst=/lab,readonly" "${HADOOP_IMAGE:-hadoop336:1.0}" sleep infinity >/dev/null
fi
docker port "$client" 2222 | grep -Fx "127.0.0.1:$port" >/dev/null
docker exec -i "$client" bash -eu <<'BOOT'
if ! id pilot >/dev/null 2>&1; then
  useradd -m -s /bin/bash -p '*' pilot
fi
mkdir -p /run/sshd /etc/pilot
if [[ ! -s /etc/pilot/host ]]; then
  ssh-keygen -q -t ed25519 -N '' -f /etc/pilot/host
fi
cp "$HADOOP_HOME"/etc/hadoop/*.xml "$HADOOP_HOME"/etc/hadoop/log4j.properties /etc/pilot/
cp /lab/*-site.xml /etc/pilot/
sed -i '/<\/configuration>/i <property><name>yarn.app.mapreduce.am.staging-dir</name><value>/user/pilot/staging</value></property>' /etc/pilot/mapred-site.xml
cat > /etc/pilot/sshd.conf <<'CONF'
Port 2222
HostKey /etc/pilot/host
PidFile /run/sshd/pilot.pid
AuthorizedKeysFile /etc/pilot/login.pub
AllowUsers pilot
PermitRootLogin no
AuthenticationMethods publickey
PasswordAuthentication no
KbdInteractiveAuthentication no
DisableForwarding yes
PermitTTY no
CONF
cat > /home/pilot/.yarnpilot-env <<ENV
export JAVA_HOME=$JAVA_HOME HADOOP_HOME=$HADOOP_HOME HADOOP_CONF_DIR=/etc/pilot
export PATH=$PATH:/opt/hive/bin
export HIVE_HOME=/opt/hive HADOOP_HEAPSIZE_MAX=384
ENV
BOOT
docker exec -i "$client" bash -ec 'cat >/etc/pilot/login.pub; chmod 644 /etc/pilot/login.pub' < "$1"
docker exec "$client" bash -ec 'if ! test -s /run/sshd/pilot.pid || ! kill -0 "$(cat /run/sshd/pilot.pid)" 2>/dev/null; then /usr/sbin/sshd -f /etc/pilot/sshd.conf; fi'
docker exec "$prefix-master" bash -ec '
 if ! hdfs dfs -test -e /user/pilot; then
    hdfs dfs -mkdir /user/pilot
    hdfs dfs -chmod 700 /user/pilot
    hdfs dfs -chown pilot /user/pilot
 fi'
docker exec -u pilot -e HOME=/home/pilot "$client" bash -ec 'source ~/.yarnpilot-env; hdfs dfs -mkdir -p /user/pilot/yarnpilot'
docker exec "$client" cat /etc/pilot/host.pub
