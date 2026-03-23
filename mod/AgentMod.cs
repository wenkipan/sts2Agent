using MegaCrit.Sts2.Core.Logging;
using MegaCrit.Sts2.Core.Modding;

namespace Sts2Agent;

[ModInitializer("Initialize")]
public class AgentMod
{
    private static AgentHttpServer? _server;

    public static void Initialize()
    {
        Log.Info("[Agent] Initializing...");
        _server = new AgentHttpServer(5555);
        _server.Start();
        Log.Info("[Agent] HTTP server started on :5555");
    }
}
