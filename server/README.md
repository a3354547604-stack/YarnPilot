# YarnPilot 本机服务 · v0.2.0-alpha.1

Spring Boot 服务同时提供前端页面、偏好设置、SQLite 连接档案和 ResourceManager 只读检查与实时采集。本阶段作业演练在浏览器内完成。服务继续使用 v0.1.0 的 API 和 SQLite 结构，没有作业提交接口。浏览器直接打开 web/dist/index.html 时仅运行离线预览。

## 构建和运行

本轮在 Windows 测试了 Java 21、Maven 3.9.11、Node.js 24 和 npm。构建前确认 `java -version`、`mvn -v` 均使用 Java 21。以下命令从仓库根目录执行，先构建页面，再将最新页面打入 JAR。

```sh
cd web
npm ci
npm run build
cd ../server
mvn clean package
cd ..
java -jar server/target/yarnpilot.jar
```

构建完成后 Windows 也可双击根目录的 [start-yarnpilot.cmd](../start-yarnpilot.cmd)。脚本优先使用 YARNPILOT_JAVA_HOME，其次读取可选的本机文件 `%LOCALAPPDATA%\YarnPilot\build\java-home.txt` 第一行所写的 JDK 根目录，再尝试 JAVA_HOME 和 PATH。首次构建需要下载依赖，后续启动已构建的 JAR 只需要 Java 21。

服务启动后打开 [本机设置页](http://127.0.0.1:8080/#settings)。进程在启动终端中运行，用 Ctrl+C 停止。重新构建前先停止服务，避免 Windows 锁定 JAR。端口冲突时设置环境变量 `YARNPILOT_PORT` 并按新端口访问。只在本机使用，不要将未鉴权的服务暴露给其他主机。

## 配置与检查

1. 填写连接名称和 ResourceManager 的 Web 根地址，保留协议和实际端口，去掉页面路径。当前只支持一条连接，不接受用户名、密码、查询参数或 URL 片段。
2. 「测试连接」只检查表单中的地址。「保存并检查」会保存格式有效的配置，即使目标此时不可用。保存后重启服务会重新检查。「清除连接」经二次确认后只删除本地配置。更换服务根地址会生成新连接编号，旧监控标签页在下一次采集时提示刷新。
3. 检查使用 [Hadoop ResourceManager REST API](https://hadoop.apache.org/docs/stable/hadoop-yarn/hadoop-yarn-site/ResourceManagerRest.html)，只请求集群信息，不跟随重定向。检查与单次采集各有 4.5 秒预算。检查成功只表示能取得集群 ID。
4. 保存后点击「查看实时监控」，或访问 [实时概览](http://127.0.0.1:8080/?source=live#overview)。服务读取 info、metrics、nodes、scheduler、apps，不转发浏览器凭据。见 [采集接口](../docs/architecture/06-API接口文档.md) 与 [实验环境](../lab/README.md)。默认主页仍为模拟模式。
5. 语言和主题自动保存到本机 SQLite。存储失败时页面提供重试入口。玻璃参数仍由浏览器本地保存。

默认数据文件为用户主目录下的 `.yarnpilot/settings.sqlite`。可设置 `YARNPILOT_DATA_DIR` 指向独立可写目录。测试使用临时目录，不复用个人配置。备份、回退和表结构见 [数据库设计](../docs/architecture/05-数据库设计.md)。

## 验证

在 server 目录执行 `mvn test` 验证数据库初始化、配置校验、服务重启、采集中连接变更、异常响应分类与本机访问限制。构建 JAR 后在 web 目录执行 `npm run test:settings`，用本机 Chrome 和测试端点完成前后端联调。测试会自行申请临时端口。前端开发时可将 YARNPILOT_API 设为本机 Spring Boot 服务的根地址再运行 `npm run dev`，未指定时只启用离线预览。
