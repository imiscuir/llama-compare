#!/usr/bin/env python3
import os, sys, json, subprocess, signal
from http.server import HTTPServer, SimpleHTTPRequestHandler
from socketserver import ThreadingMixIn

DIR = os.path.dirname(os.path.abspath(__file__))
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8899
os.chdir(DIR)


class ThreadedServer(ThreadingMixIn, HTTPServer):
    allow_reuse_address = True


class Handler(SimpleHTTPRequestHandler):

    def log_message(self, fmt, *args):
        pass

    # --- GET ---------------------------------------------------------------

    def do_GET(self):
        path = self.path.split('?')[0]
        if path == '/config':
            return self.send_json({
                'prompts': self.load_prompts(),
                'models': self.load_models(),
            })
        super().do_GET()

    # --- POST --------------------------------------------------------------

    def do_POST(self):
        if self.path == '/run':
            return self.handle_run()
        self.send_json_error(404, 'Not Found')

    # --- /run (SSE stream) -------------------------------------------------

    def handle_run(self):
        content_len = int(self.headers.get('Content-Length', 0))
        body = json.loads(self.rfile.read(content_len)) if content_len else {}

        prompt = body.get('prompt', 'dir-compare')
        models = body.get('models', [])
        custom_prompt = body.get('custom_prompt', '')

        cmd = ['bash', 'llama_compare.sh',
               '--prompt', prompt,
               '--models', ','.join(models)]
        if prompt == 'custom' and custom_prompt:
            cmd += ['--custom-prompt', custom_prompt]

        self.send_response(200)
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('Connection', 'keep-alive')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()

        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            bufsize=1,
        )

        try:
            for line in iter(proc.stdout.readline, ''):
                if not line:
                    break
                payload = json.dumps({'type': 'line', 'text': line.rstrip()})
                self.wfile.write(f'data: {payload}\n\n'.encode())
                self.wfile.flush()
        except BrokenPipeError:
            proc.kill()

        proc.wait()
        done = json.dumps({'type': 'done', 'code': proc.returncode})
        try:
            self.wfile.write(f'data: {done}\n\n'.encode())
            self.wfile.flush()
        except BrokenPipeError:
            pass

    # --- helpers -----------------------------------------------------------

    def load_prompts(self):
        prompts = {}
        path = os.path.join(DIR, 'config', 'prompts.txt')
        try:
            with open(path) as f:
                for line in f:
                    stripped = line.split('#')[0].strip()
                    if not stripped:
                        continue
                    key, _, text = stripped.partition(': ')
                    if key and text:
                        prompts[key] = text
        except FileNotFoundError:
            pass
        prompts['custom'] = ''
        return prompts

    def load_models(self):
        models = []
        path = os.path.join(DIR, 'config', 'models.txt')
        try:
            with open(path) as f:
                for line in f:
                    stripped = line.split('#')[0].strip()
                    if stripped:
                        models.append(stripped)
        except FileNotFoundError:
            pass
        return models

    def send_json(self, data, status=200):
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())

    def send_json_error(self, status, message):
        self.send_json({'error': message}, status)


if __name__ == '__main__':
    server = ThreadedServer(('', PORT), Handler)
    print(f'Serving at http://localhost:{PORT}')
    print(f'  Dashboard: http://localhost:{PORT}/index.html')
    print(f'  Run page:  http://localhost:{PORT}/run.html')
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\nShutting down...')
        server.shutdown()
