"""Read-only software readiness and screen timing. Physical scan/calls need operator."""
import json
import time
import urllib.request
from .supervisor import readiness
from .records import RUNTIME

def main():
    checks={}
    for path in ('/live','/dashboard','/simulation','/core-loop/camera','/core-loop/demo'):
        start=time.monotonic()
        with urllib.request.urlopen('http://127.0.0.1:8000'+path,timeout=5) as response:
            data=response.read();checks[path]=dict(status=response.status,seconds=round(time.monotonic()-start,3),bytes=len(data))
    result=dict(readiness=readiness(),screenChecks=checks,physicalCameraLatency=None,relayCallDurations=None,visualVerificationAvailable=False,underThreeMinutesVerified=False)
    RUNTIME.mkdir(parents=True,exist_ok=True);(RUNTIME/'rehearsal.json').write_text(json.dumps(result,indent=2));print(json.dumps(result,indent=2))
if __name__=='__main__':main()
