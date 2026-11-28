browser --> nginx --> next.js container --> supabase/azure

1) HTTP error codes
    a) 200 - success
    b) 300 - redirection 
    c) 400 - client error
        i) 401 - unauthorised (invalid auth)
        ii) 403 - forbidden (insufficient clearence)
        iii) 404 - not found 
        iv) 429 - too many requests
    d) 500 - server error 
        i) 500 - internal server error (check next.js, nginx passed the request successfully)
        ii) 501 - not implemented (exotic HTTP verbs not implemented, check access.log)
        iii) 502 - bad gateway (nginx could not get a valid http from next.js so check error log of nginx)
        iv) 503 - service unavail (server arrive and reachable, intentionally refusing extra traffic. Happens when rate limiter of  
                  azure/supabase kicks in OR run out of api/allowance)
        v) 504 - gateway timeout (next.js is running and accepted connections but took too long to finish, slow API calls)
