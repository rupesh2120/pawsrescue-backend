//10.3 Auth middleware: We will create a middleware to validate the token for all the api calls during authentication. We will use this middleware in the routes that require authentication. We will create a new file called auth.js in the middlewares folder and write the logic to validate the token in this file. We will use jwt.verify() method to verify the token and if the token is valid, we will call next() method to pass the control to the next middleware or route handler. If the token is invalid, we will return a 401 Unauthorized response.
const jwt = require("jsonwebtoken")
const User = require("../models/users")

const userAuth = async (req, res, next) => {
  try{
    const {token} = req.cookies;

    if(!token){
      return res.status(401).send("Please Login!!");
    }

    const decodedMessage = await jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] })

    const { _id } = decodedMessage

    const user = await User.findById({_id})
    
    if(!user){
      throw new Error("User does not exist")
    }

    req.user = user
    next() //it is called to move to next request handler
  }catch(err){
    res.status(401).json({ message: "Invalid or expired session" })
  }
}

const optionalUserAuth = async (req, res, next) => {
  try {
    const token = req.cookies?.token;

    if (token) {
      const { _id } = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
      req.user = await User.findById(_id);
    }
  } catch (err) {
    // Public routes continue as anonymous when the cookie is missing or invalid.
  }

  next();
};

module.exports = {
  userAuth,
  optionalUserAuth,
}