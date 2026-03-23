using System;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using MegaCrit.Sts2.Core.Logging;

namespace Sts2Agent;

public class AgentHttpServer
{
    private readonly int _port;
    private readonly HttpListener _listener;
    private Thread? _thread;

    public AgentHttpServer(int port)
    {
        _port = port;
        _listener = new HttpListener();
        _listener.Prefixes.Add($"http://localhost:{port}/");
    }

    public void Start()
    {
        _listener.Start();
        _thread = new Thread(ListenLoop) { IsBackground = true, Name = "AgentHttp" };
        _thread.Start();
    }

    private void ListenLoop()
    {
        Log.Info("[Agent] HTTP listener thread started");
        while (_listener.IsListening)
        {
            try
            {
                var ctx = _listener.GetContext();
                _ = Task.Run(() => HandleRequest(ctx));
            }
            catch (HttpListenerException)
            {
                break;
            }
            catch (Exception e)
            {
                Log.Error($"[Agent] Listener error: {e}");
            }
        }
    }

    private void HandleRequest(HttpListenerContext ctx)
    {
        var req = ctx.Request;
        var resp = ctx.Response;

        try
        {
            string path = req.Url?.AbsolutePath ?? "/";
            string method = req.HttpMethod;

            string body;
            int code;

            if (method == "GET")
            {
                (code, body) = HandleGet(path);
            }
            else if (method == "POST")
            {
                string requestBody;
                using (var reader = new System.IO.StreamReader(req.InputStream, Encoding.UTF8))
                    requestBody = reader.ReadToEnd();
                (code, body) = HandlePost(path, requestBody);
            }
            else
            {
                code = 405;
                body = """{"error":"Method not allowed"}""";
            }

            resp.StatusCode = code;
            resp.ContentType = path.StartsWith("/dump/") ? "text/plain; charset=utf-8" : "application/json";
            byte[] buf = Encoding.UTF8.GetBytes(body);
            resp.ContentLength64 = buf.Length;
            resp.OutputStream.Write(buf, 0, buf.Length);
        }
        catch (Exception e)
        {
            Log.Error($"[Agent] Request error: {e}");
            try
            {
                resp.StatusCode = 500;
                byte[] buf = Encoding.UTF8.GetBytes($"{{\"error\":\"{EscapeJson(e.Message)}\"}}");
                resp.ContentLength64 = buf.Length;
                resp.OutputStream.Write(buf, 0, buf.Length);
            }
            catch { }
        }
        finally
        {
            resp.Close();
        }
    }

    private (int code, string body) HandleGet(string path)
    {
        try
        {
            Log.Info($"[Agent] GET {path}");
            var result = path switch
            {
                "/" => (200, """{"status":"ok"}"""),
                "/phase" => (200, StateReader.ReadPhase()),
                _ when path.StartsWith("/dump/") => HandleDump(path[6..]),
                _ => (404, $"{{\"error\":\"Unknown endpoint: {EscapeJson(path)}\"}}")
            };
            Log.Info($"[Agent] GET {path} => {result.Item1}");
            return result;
        }
        catch (Exception e)
        {
            Log.Error($"[Agent] GET {path} error: {e}");
            return (500, $"{{\"error\":\"{EscapeJson(e.Message)}\"}}");
        }
    }

    private (int code, string body) HandlePost(string path, string requestBody)
    {
        try
        {
            Log.Info($"[Agent] POST {path}");
            var result = path switch
            {
                "/action" => (200, ActionRouter.Dispatch(requestBody)),
                _ => (404, $"{{\"error\":\"Unknown endpoint: {EscapeJson(path)}\"}}")
            };
            Log.Info($"[Agent] POST {path} => {result.Item1}");
            return result;
        }
        catch (Exception e)
        {
            Log.Error($"[Agent] POST {path} error: {e}");
            return (500, $"{{\"error\":\"{EscapeJson(e.Message)}\"}}");
        }
    }

    private static (int code, string body) HandleDump(string type)
    {
        try
        {
            return (200, DataDumper.Dump(type));
        }
        catch (ArgumentException e)
        {
            return (400, $"{{\"error\":\"{EscapeJson(e.Message)}\"}}");
        }
    }

    private static string EscapeJson(string s)
    {
        return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\n", "\\n").Replace("\r", "\\r");
    }
}
