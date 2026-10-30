const express = require("express");
const bcrypt = require("bcrypt");

const authRouter = express.Router();

const { validateSignupData } = require("../utils/validation");
const { userAuth } = require("../middlewares/auth");

const User = require("../models/users");

const publicUserData = (user) => ({
  _id: user._id,
  name: user.name,
  email: user.email,
  role: user.role,
  contactPreference: user.contactPreference,
  isEmailVerified: user.isEmailVerified,
  phone: user.phone,
  avatar: user.avatar,
  orgName: user.orgName,
  address: user.address,
  bio: user.bio,
});

authRouter.get("/profile", userAuth, (req, res) => {
  res.json(publicUserData(req.user));
});

authRouter.patch("/profile", userAuth, async (req, res) => {
  try {
    const allowedFields = ["phone", "avatar", "orgName", "address", "bio", "role", "contactPreference"];
    const updates = Object.fromEntries(
      Object.entries(req.body).filter(([key]) => allowedFields.includes(key)),
    );
    Object.assign(req.user, updates);
    const savedUser = await req.user.save();
    res.json(publicUserData(savedUser));
  } catch (error) {
    res.status(400).json({ message: "Could not update profile", error: error.message });
  }
});

authRouter.post("/signup", async (req, res) => {
  try {
    //S2. 9 Encrypting Passwords
    //Validation of data: signup.login and encrypt the password(we create a helper function to validate (in the utils folder))

    validateSignupData(req);

    const { name, email, password } = req.body;

    //Encrypt the password, for this we are going to create validation.js file in utils folder and write the validation logic there. We will use bcryptjs library to encrypt the password before saving it to the database. We will use bcryptjs.hash() method to hash the password and then save it to the database. We will also use bcryptjs.compare() method to compare the hashed password with the plain text password during login.

    const passwordHash = await bcrypt.hash(password, 10); //S2. 9 Encrypting Passwords: We will use bcryptjs library to encrypt the password before saving it to the database. We will use bcryptjs.hash() method to hash the password and then save it to the database. We will also use bcryptjs.compare() method to compare the hashed password with the plain text password during login.

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ error: "Email already exists" });
    }

    //create a new user in the database

    const user = new User({
      name,
      email,
      password: passwordHash,
    });

    const savedUser = await user.save();
    const token = await user.getJWT();

    res.cookie("token", token, {
      httpOnly: true,
      secure: false,
      sameSite: "lax",
      maxAge: 8 * 60 * 60 * 1000,
    });
    res.json({
      message: "User added successfully",
      data: publicUserData(savedUser),
    });
  } catch (error) {
    res
      .status(400)
      .json({ message: "Error adding user", error: error.message });
  }
});

authRouter.post("/login", async (req, res) => {
  try {
    const { identifier, email, emailId, name, password } = req.body;
    const loginIdentifier = (identifier ?? email ?? emailId ?? name ?? "").trim();

    if (!loginIdentifier || !password) {
      return res.status(400).json({
        message: "Email/name and password are required",
      });
    }

    const user = await User.findOne({
      $or: [
        { email: loginIdentifier.toLowerCase() },
        { name: loginIdentifier },
      ],
    }).select("+password");

    if (!user) {
      return res.status(401).json({ message: "Invalid name, email, or password" });
    }

    const isPasswordValid = bcrypt.compareSync(password, user.password); //S2. 9 Encrypting Passwords: We will use bcryptjs library to encrypt the password before saving it to the database. We will use bcryptjs.hash() method to hash the password and then save it to the database. We will also use bcryptjs.compare() method to compare the hashed password with the plain text password during login.

    if (!isPasswordValid) {
      return res.status(401).json({ message: "Invalid name, email, or password" });
    }
    if (isPasswordValid) {
      //S2. 10: Create a JWT token

      //Add the token in cookie and send it to the client. We will use jsonwebtoken library to create a JWT token. We will use jwt.sign() method to create a JWT token and then send it to the client. We will also use jwt.verify() method to verify the JWT token during authentication.
      //10.1 first we install jsonwebtoken

      const token = await user.getJWT(); // here we are hiding user id in the token and we are using a secret key to sign the token. This secret key should be known only to the server and should not be shared with anyone. We will use this secret key to verify the token during authentication.
      // res.cookie("token", token, { httpOnly: true });
      res.cookie("token", token, {
        httpOnly: true,
        secure: false,
        sameSite: "lax",
        maxAge: 8 * 60 * 60 * 1000,
      });
      res.json(publicUserData(user));
    }
  } catch (error) {
    res.status(400).json({ message: "Error logging in", error: error.message });
  }
  //create a new user in the database
});

authRouter.post("/logout", (req, res) => {
  res.clearCookie("token", {
    httpOnly: true,
    secure: false,
    sameSite: "lax",
  });

  res.json({ message: "Logged out successfully" });
});

module.exports = authRouter;
