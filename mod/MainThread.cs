using System;
using System.Threading.Tasks;
using Godot;

namespace Sts2Agent;

/// <summary>
/// Dispatches work to Godot's main thread. Required for accessing Godot node tree.
/// </summary>
public static class MainThread
{
    /// <summary>
    /// Run a synchronous function on the main thread, blocking the caller until complete.
    /// Use for GET endpoints that need to read Godot UI nodes.
    /// </summary>
    public static string Read(Func<string> func)
    {
        var tcs = new TaskCompletionSource<string>();
        Callable.From(() =>
        {
            try { tcs.SetResult(func()); }
            catch (Exception e) { tcs.TrySetResult($"{{\"error\":\"{Escape(e.Message)}\"}}"); }
        }).CallDeferred();
        return tcs.Task.GetAwaiter().GetResult();
    }

    /// <summary>
    /// Run an async function on the main thread, blocking the caller until complete.
    /// Use for POST actions that need to execute game commands.
    /// </summary>
    public static string Execute(Func<Task<string>> func)
    {
        var tcs = new TaskCompletionSource<string>();
        Callable.From(() => RunAsync(func, tcs)).CallDeferred();
        return tcs.Task.GetAwaiter().GetResult();
    }

    private static async void RunAsync(Func<Task<string>> func, TaskCompletionSource<string> tcs)
    {
        try { tcs.SetResult(await func()); }
        catch (Exception e) { tcs.TrySetResult($"{{\"error\":\"{Escape(e.Message)}\"}}"); }
    }

    private static string Escape(string s) =>
        s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\n", "\\n").Replace("\r", "\\r");
}
